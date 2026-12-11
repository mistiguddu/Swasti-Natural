import AppError from '../utils/AppError.js';
import { assertObjectId, parseListQuery, searchRegex } from '../utils/query.js';
import { AUTOMATION_CHANNELS, AutomationLog, AutomationRule, AutomationSetting, WEEKDAYS } from '../models/Automation.js';
import { isChannelConfigured, publicCredentials } from '../config/automation-credentials.js';
import { CHANNEL_LABELS, getConfig, getConfigDocument, webhookInfo } from './automation-config.js';
import { graphPost } from './meta.service.js';
import { applyLabel, renewWatchIfNeeded, startWatch } from './gmail.service.js';
import { deliver } from './social-inbox.service.js';
import { SocialConversation } from '../models/SocialInbox.js';
import { getSettings } from './setting.service.js';
import { notify } from './notification.service.js';
import { sendMail } from '../utils/mailer.js';
import { broadcastAutomationSystem } from './realtime.js';

export { getConfigDocument };

function assertChannel(channel) {
  if (!AUTOMATION_CHANNELS.includes(channel)) throw new AppError('Unknown channel', 404);
  return channel;
}

/* ───────────── Configuration ───────────── */

/** Channel data for the dashboard. Credentials come from .env; only their status is included. */
function publicChannel(channel, data = {}) {
  const state = data.state ?? {};
  return {
    enabled: Boolean(data.enabled),
    connection: data.connection ?? {},
    messages: data.messages ?? {},
    quickReplies: data.quickReplies ?? [],
    lastEventAt: data.lastEventAt ?? null,
    credentials: publicCredentials(channel),
    webhook: webhookInfo(channel),
    ...(channel === 'gmail' ? { watch: { expiration: state.watchExpiration ?? null, error: state.watchError ?? '' } } : {}),
  };
}

export async function getAutomationConfig() {
  const doc = await getConfig();
  return {
    system: doc.system,
    channels: Object.fromEntries(AUTOMATION_CHANNELS.map((channel) => [channel, publicChannel(channel, doc.channels?.[channel])])),
    updatedAt: doc.updatedAt,
  };
}

export async function updateSystem(values) {
  const doc = await getConfigDocument();
  doc.set('system', { ...doc.toObject().system, ...values });
  await doc.save();
  broadcastAutomationSystem(doc.toObject().system);
  return getAutomationConfig();
}

/** Saves the dashboard settings of one channel (credentials are not accepted here: they live in .env). */
export async function updateChannel(channel, { enabled, connection, messages, quickReplies }) {
  assertChannel(channel);
  const doc = await getConfigDocument();
  const current = doc.toObject().channels?.[channel] ?? {};
  const turningOn = enabled && !current.enabled;
  // Block switching a channel ON without credentials; saving its other settings always works.
  if (turningOn && !isChannelConfigured(channel)) {
    throw new AppError('Add this channel\'s credentials to the server .env file and restart the API before turning it on.', 400);
  }
  doc.set(`channels.${channel}`, {
    ...current,
    enabled: enabled ?? current.enabled,
    connection: connection ?? current.connection ?? {},
    messages: messages ?? current.messages ?? {},
    quickReplies: quickReplies ?? current.quickReplies ?? [],
  });
  doc.markModified(`channels.${channel}`);
  await doc.save();
  let warning = '';
  if (channel === 'messenger') warning = await syncMessengerProfile(doc.toObject());
  if (channel === 'gmail' && turningOn) {
    try {
      await startWatch();
    } catch (error) {
      warning = `Saved, but Gmail notifications could not be started: ${error.message}`;
    }
  }
  const result = (await getAutomationConfig()).channels[channel];
  result.warning = warning;
  return result;
}

/** Dashboard button: (re)starts Gmail push notifications now. */
export async function restartGmailWatch() {
  if (!isChannelConfigured('gmail')) throw new AppError('Gmail credentials are missing in the API server .env file', 400);
  try {
    await startWatch();
  } catch (error) {
    throw new AppError(`Gmail watch failed: ${error.message}`, 400);
  }
  return (await getAutomationConfig()).channels.gmail;
}

/** Pushes the greeting text + "Get Started" button to the Page's Messenger profile. Returns a warning or ''. */
async function syncMessengerProfile(doc) {
  const greeting = doc.channels.messenger?.messages?.greetingText;
  if (!greeting || !isChannelConfigured('messenger')) return '';
  try {
    await graphPost('messenger', 'me/messenger_profile', {
      greeting: [{ locale: 'default', text: greeting.slice(0, 160) }],
      get_started: { payload: 'GET_STARTED' },
    });
    return '';
  } catch (error) {
    return `Saved, but Messenger greeting could not be updated: ${error.message}`;
  }
}

/** Background jobs: keep the Gmail watch alive (it expires after 7 days). */
let jobsStarted = false;
export function startAutomationJobs() {
  if (jobsStarted) return;
  jobsStarted = true;
  renewWatchIfNeeded().catch(() => {});
  setInterval(() => renewWatchIfNeeded().catch(() => {}), 6 * 3600 * 1000).unref();
}

/* ───────────── Rules ───────────── */

export async function listRules(query = {}) {
  const { page, limit, skip } = parseListQuery(query, { maxLimit: 200 });
  const filter = {};
  if (AUTOMATION_CHANNELS.includes(query.channel)) filter.channels = query.channel;
  if (['active', 'inactive'].includes(query.status)) filter.status = query.status;
  const search = searchRegex(query.search);
  if (search) filter.$or = [{ name: search }, { keywords: search }, { response: search }];
  const [items, total] = await Promise.all([
    AutomationRule.find(filter).sort({ priority: -1, createdAt: -1 }).skip(skip).limit(limit),
    AutomationRule.countDocuments(filter),
  ]);
  return { items, pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) } };
}

export const createRule = (values) => AutomationRule.create(values);

export async function updateRule(id, values) {
  const rule = await AutomationRule.findByIdAndUpdate(assertObjectId(id), values, { returnDocument: 'after', runValidators: true });
  if (!rule) throw new AppError('Rule not found', 404);
  return rule;
}

export async function deleteRule(id) {
  const rule = await AutomationRule.findByIdAndDelete(assertObjectId(id));
  if (!rule) throw new AppError('Rule not found', 404);
}

/* ───────────── Activity ───────────── */

export async function listLogs(query = {}) {
  const { page, limit, skip } = parseListQuery(query, { maxLimit: 100 });
  const filter = {};
  if (AUTOMATION_CHANNELS.includes(query.channel)) filter.channel = query.channel;
  if (['sent', 'failed', 'skipped'].includes(query.status)) filter.status = query.status;
  const [items, total] = await Promise.all([
    AutomationLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('rule', 'name'),
    AutomationLog.countDocuments(filter),
  ]);
  return { items, pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) } };
}

/** Counts for the last 30 days, per channel and status. */
export async function getStats() {
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  const [rows, activeRules] = await Promise.all([
    AutomationLog.aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: { channel: '$channel', status: '$status' }, count: { $sum: 1 } } },
    ]),
    AutomationRule.countDocuments({ status: 'active' }),
  ]);
  const channels = Object.fromEntries(AUTOMATION_CHANNELS.map((channel) => [channel, { sent: 0, failed: 0, skipped: 0 }]));
  for (const row of rows) channels[row._id.channel][row._id.status] = row.count;
  return { channels, activeRules, since };
}

/* ───────────── Reply engine ───────────── */

function localClock(timezone, date) {
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(date).map((part) => [part.type, part.value]));
    return { day: parts.weekday.toLowerCase().slice(0, 3), time: `${parts.hour}:${parts.minute}` };
  } catch {
    return localClock('UTC', date);
  }
}

export function isWithinBusinessHours(system, date = new Date()) {
  const { day, time } = localClock(system.timezone || 'Asia/Dhaka', date);
  const slot = system.businessHours?.find((entry) => entry.day === day);
  if (!slot?.open) return false;
  return slot.start <= slot.end ? time >= slot.start && time < slot.end : time >= slot.start || time < slot.end;
}

const DAY_NAMES = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
function describeHours(system) {
  const open = WEEKDAYS.map((day) => system.businessHours?.find((entry) => entry.day === day)).filter((slot) => slot?.open);
  if (!open.length) return 'during business hours';
  const groups = new Map();
  for (const slot of open) {
    const key = `${slot.start}–${slot.end}`;
    groups.set(key, [...(groups.get(key) ?? []), DAY_NAMES[slot.day]]);
  }
  return [...groups].map(([hours, days]) => `${days.join(', ')} ${hours}`).join('; ');
}

const normalise = (value) => String(value ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

/* Smart Q&A matching: word overlap that tolerates extra words, word order, punctuation and
   Bangla/English suffixes. Not AI; predictable and fast. */
const STOPWORDS = new Set(('a an the is are am was were be do does did i me my you your we our it its this that these those to of for in on at '
  + 'with and or please pls plz can could would will shall may might what whats how which who whom when where why there here hi hello '
  + 'have has had any some get got available ase ache ache? need want know tell just also '
  + 'sir apu vai bhai bro ki ke er ta ti টা টি কি কী কে এর আমি আমার আপনার আপনি একটু প্লিজ ভাই আপু আছে আছেন হবে চাই জানতে').split(' '));

const tokens = (value) => normalise(value).split(/[^\p{L}\p{N}]+/u).filter((word) => word && !STOPWORDS.has(word));

const sameWord = (a, b) => a === b || (Math.min(a.length, b.length) >= 3 && (a.startsWith(b) || b.startsWith(a)));

/** 0..1 — how well the customer's message covers a question (or one of its other wordings). */
function phraseScore(phrase, messageWords, messageText) {
  const wanted = tokens(phrase);
  if (!wanted.length) return normalise(phrase) && messageText.includes(normalise(phrase)) ? 1 : 0;
  const found = wanted.filter((word) => messageWords.some((other) => sameWord(word, other))).length;
  const score = found / wanted.length;
  // A one- or two-word question must be fully present; longer ones may miss one word in four.
  return wanted.length <= 2 ? (score === 1 ? 1 : 0) : (score >= 0.75 ? score : 0);
}

/** Match strength of a rule for a message: 0 = no match, 1 = perfect. */
export function ruleScore(rule, text) {
  const message = normalise(text);
  if (!message) return 0;
  if (rule.matchType === 'smart') {
    const words = tokens(message);
    return Math.max(0, ...[rule.name, ...(rule.keywords ?? [])].map((phrase) => phraseScore(phrase, words, message)));
  }
  return rule.keywords.some((keyword) => {
    const word = normalise(keyword);
    if (!word) return false;
    if (rule.matchType === 'exact') return message === word;
    if (rule.matchType === 'starts_with') return message.startsWith(word);
    return message.includes(word);
  }) ? 1 : 0;
}

export const ruleMatches = (rule, text) => ruleScore(rule, text) > 0;

function fill(template, context) {
  return String(template ?? '').replace(/\{\{\s*(\w+)\s*\}\}/g, (match, key) => (context[key] ?? match)).replace(/\s+\n/g, '\n').trim();
}

/**
 * Decides what (if anything) to send for one incoming message. Pure decision: it reads history but
 * writes nothing, so the dashboard's test console can use it safely.
 */
export async function decideReply({ channel, text, contactId, contactName = '', isFirstContact, botPausedUntil, now = new Date(), ignoreSwitches = false }) {
  const doc = await getConfig();
  const { system } = doc;
  const channelConfig = doc.channels?.[channel] ?? {};
  const channelMessages = channelConfig.messages ?? {};
  const store = (await getSettings()).general?.storeName ?? '';
  const openNow = isWithinBusinessHours(system, now);
  const context = { name: contactName || 'there', store, hours: describeHours(system), channel: CHANNEL_LABELS[channel] };
  const signature = channel === 'gmail' ? (channelMessages.signature || system.signature) : '';
  const result = (kind, template, extra = {}) => {
    const reply = fill(template, context);
    return { kind, reply: signature && reply ? `${reply}\n\n${fill(signature, context)}` : reply, openNow, ...extra };
  };
  const skip = (reason) => ({ kind: 'skipped', reply: '', reason, openNow });

  if (!ignoreSwitches) {
    if (!system.enabled) return skip('Automation is turned off in Automation System.');
    if (!channelConfig.enabled) return skip(`${CHANNEL_LABELS[channel]} auto-reply is turned off.`);
  }
  if (system.blockedContacts?.some((entry) => normalise(entry) === normalise(contactId))) return skip('This contact is on the blocked list.');
  if (botPausedUntil && new Date(botPausedUntil) > now) return skip('A team member is handling this conversation, so the bot stays quiet.');

  const history = contactId
    ? await AutomationLog.find({ channel, contactId, status: 'sent' }).sort({ createdAt: -1 }).limit(50).lean()
    : [];
  const minutesAgo = (entry) => (now - new Date(entry.createdAt)) / 60000;

  const lastHandoff = history.find((entry) => entry.kind === 'handoff');
  if (system.handoff?.enabled && lastHandoff && minutesAgo(lastHandoff) < (system.handoff.pauseMinutes ?? 0)) {
    return skip('A team member was requested recently, so the bot stays quiet for this conversation.');
  }
  if (history.filter((entry) => minutesAgo(entry) < 60).length >= (system.maxRepliesPerHour ?? 10)) {
    return skip('Hourly reply limit for this contact reached.');
  }

  if (system.handoff?.enabled && system.handoff.keywords?.length && ruleMatches({ matchType: 'contains', keywords: system.handoff.keywords }, text)) {
    return result('handoff', system.handoff.message);
  }

  const rules = await AutomationRule.find({ status: 'active', channels: channel }).sort({ priority: -1, createdAt: 1 }).lean();
  const rule = bestRule(rules.filter((candidate) => candidate.schedule === 'always'
    || (candidate.schedule === 'business_hours' && openNow)
    || (candidate.schedule === 'after_hours' && !openNow)), text)?.rule;
  if (rule) return result('rule', rule.response, { rule: { id: String(rule._id), name: rule.name, emailSubject: rule.emailSubject } });

  const lastAuto = history[0];
  const coolingDown = lastAuto && minutesAgo(lastAuto) < (system.cooldownMinutes ?? 0);
  const firstContact = isFirstContact ?? !history.some((entry) => minutesAgo(entry) < (system.welcomeResetHours ?? 24) * 60);

  if (!openNow && system.sendAway && !coolingDown) return result('away', channelMessages.awayMessage || system.awayMessage);
  if (firstContact && system.sendWelcome) return result('welcome', channelMessages.welcomeMessage || system.welcomeMessage, { quickReplies: channelConfig.quickReplies ?? [] });
  if (system.sendFallback && !coolingDown) return result('fallback', system.fallbackMessage);
  return skip('Already replied recently (cool-down), so no automatic message was sent.');
}

/** Highest-scoring rule (ties: higher priority, then older). */
function bestRule(rules, text) {
  let best = null;
  for (const rule of rules) {
    const score = ruleScore(rule, text);
    if (score > 0 && (!best || score > best.score)) best = { rule, score };
  }
  return best;
}

/** Smart Q&A tester: which saved answers fit this question (nothing is sent). */
export async function matchQuestion({ text, channel }) {
  const rules = await AutomationRule.find({ status: 'active', channels: channel }).sort({ priority: -1, createdAt: 1 }).lean();
  const matches = rules.map((rule) => ({ id: String(rule._id), question: rule.name, answer: rule.response, score: ruleScore(rule, text) }))
    .filter((item) => item.score > 0).sort((a, b) => b.score - a.score).slice(0, 3);
  return { matches };
}

/** Dashboard test console. */
export async function simulate({ channel, text, contactName, firstContact }) {
  assertChannel(channel);
  return decideReply({ channel, text, contactName, contactId: '', isFirstContact: firstContact, ignoreSwitches: false });
}

/* ───────────── Running on incoming messages ───────────── */

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

function gmailShouldSkip(settings, inbound) {
  const sender = inbound.email?.from ?? '';
  if (settings.skipNoReply !== false && (inbound.email?.autoGenerated || /(^|[._+-])(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounce)/i.test(sender))) {
    return 'Automatic or no-reply sender.';
  }
  const blocked = (settings.skipSenders ?? []).map((entry) => entry.toLowerCase());
  if (blocked.some((entry) => sender === entry || (entry.startsWith('@') && sender.endsWith(entry)))) return 'Sender is on the Gmail skip list.';
  if (settings.onlyFirstEmail !== false && inbound.email && inbound.email.messageId !== inbound.email.threadId) return 'Only the first email of a thread is answered automatically.';
  return '';
}

/**
 * Runs the automation for one stored customer message and sends the reply through the inbox
 * (so it appears in the conversation). Never throws.
 */
export async function runAutomation(conversation, inbound) {
  const { channel } = conversation;
  const contactId = conversation.externalUserId;
  const contactName = conversation.customer?.name || conversation.customer?.username || '';
  const text = inbound.text ?? '';
  if (conversation.blocked) return;
  try {
    const doc = await getConfig();
    await AutomationSetting.updateOne({ _id: 'automation' }, { $set: { [`channels.${channel}.lastEventAt`]: new Date() } });
    const log = (fields) => AutomationLog.create({ channel, contactId, contactName, incoming: text.slice(0, 2000), ...fields });

    let decision;
    const tapped = Number.isInteger(inbound.quickReplyIndex) ? doc.channels[channel]?.quickReplies?.[inbound.quickReplyIndex] : null;
    const gmailSkip = channel === 'gmail' ? gmailShouldSkip(doc.channels.gmail?.messages ?? {}, inbound) : '';
    if (gmailSkip) decision = { kind: 'skipped', reason: gmailSkip };
    else if (tapped?.reply && doc.system.enabled && doc.channels[channel]?.enabled) decision = { kind: 'rule', reply: tapped.reply };
    else decision = await decideReply({ channel, text, contactId, contactName, botPausedUntil: conversation.botPausedUntil });

    if (decision.kind === 'skipped') {
      await log({ kind: 'skipped', status: 'skipped', error: decision.reason });
      return;
    }
    const delay = (doc.system.replyDelaySeconds ?? 0) * 1000;
    if (delay) await wait(Math.min(delay, 60000));
    const sent = await deliver(conversation, {
      text: decision.reply, sender: 'bot', automationKind: decision.kind, quickReplies: decision.quickReplies ?? [],
      subject: decision.rule?.emailSubject || undefined,
    });
    await log({ reply: decision.reply, kind: decision.kind, rule: decision.rule?.id ?? null, status: sent.status === 'failed' ? 'failed' : 'sent', error: sent.error });
    if (sent.status === 'failed') return;

    if (decision.rule?.id) await AutomationRule.updateOne({ _id: decision.rule.id }, { $inc: { hits: 1 }, $set: { lastTriggeredAt: new Date() } });
    if (channel === 'gmail' && inbound.email?.messageId) await applyLabel(inbound.email.messageId, doc.channels.gmail?.messages?.applyLabel);
    if (decision.kind === 'handoff') {
      const pause = doc.system.handoff?.pauseMinutes ?? 0;
      if (pause > 0) await SocialConversation.updateOne({ _id: conversation._id }, { $set: { botPausedUntil: new Date(Date.now() + pause * 60000) } });
      const who = contactName || contactId;
      await notify({ type: 'automation', title: `${CHANNEL_LABELS[channel]}: ${who} asked for a team member`, message: text.slice(0, 300), link: `/automation/${channel}?c=${conversation.id}` });
      if (doc.system.handoff?.notifyEmail) {
        await sendMail({ to: doc.system.handoff.notifyEmail, subject: `Customer needs a reply on ${CHANNEL_LABELS[channel]}`, text: `${who} wrote:\n\n${text}` }).catch(() => {});
      }
    }
  } catch (error) {
    console.error('[automation]', error);
  }
}

/** Instagram story replies / mentions: a fixed message, through the inbox. */
export async function runStoryReply(conversation, kind) {
  try {
    const doc = await getConfig();
    const settings = doc.channels.instagram?.messages ?? {};
    const template = kind === 'story_mention' ? settings.storyMentionMessage : settings.storyReplyMessage;
    if (!template || !doc.system.enabled || !doc.channels.instagram?.enabled) return;
    const store = (await getSettings()).general?.storeName ?? '';
    const reply = fill(template, { name: conversation.customer?.name || conversation.customer?.username || 'there', store, channel: 'Instagram' });
    const sent = await deliver(conversation, { text: reply, sender: 'bot', automationKind: 'story' });
    await AutomationLog.create({ channel: 'instagram', contactId: conversation.externalUserId, contactName: conversation.customer?.name ?? '', incoming: '[story]', reply, kind: 'story', status: sent.status === 'failed' ? 'failed' : 'sent', error: sent.error });
  } catch (error) {
    console.error('[automation story]', error);
  }
}

/** Public reply under a Facebook / Instagram comment, plus an optional private message. */
export async function runCommentReply(channel, { commentId, fromId, name, text }) {
  const doc = await getConfig();
  const settings = doc.channels[channel]?.messages ?? {};
  if (!settings.replyToComments) return;
  const store = (await getSettings()).general?.storeName ?? '';
  const context = { name: name || 'there', store, channel: CHANNEL_LABELS[channel] };
  const reply = fill(settings.commentReplyMessage || 'Thanks for your comment! We have sent you a message. 😊', context);
  let status = 'sent';
  let error = '';
  try {
    if (!doc.system.enabled || !doc.channels[channel]?.enabled) throw Object.assign(new Error('Automation is turned off'), { skipped: true });
    await graphPost(channel, channel === 'messenger' ? `${commentId}/comments` : `${commentId}/replies`, { message: reply });
    if (settings.privateReplyMessage) {
      await graphPost(channel, 'me/messages', { recipient: { comment_id: commentId }, message: { text: fill(settings.privateReplyMessage, context) } });
    }
  } catch (sendError) {
    status = sendError.skipped ? 'skipped' : 'failed';
    error = String(sendError.message).slice(0, 500);
  }
  await AutomationLog.create({ channel, contactId: fromId, contactName: name, incoming: `[comment] ${text}`.slice(0, 2000), reply, kind: 'comment', status, error });
}
