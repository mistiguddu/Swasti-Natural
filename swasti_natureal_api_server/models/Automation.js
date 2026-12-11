import mongoose from 'mongoose';
import { jsonOptions } from './shared.js';

/** Channels the auto-reply system can answer on. */
export const AUTOMATION_CHANNELS = ['messenger', 'whatsapp', 'instagram', 'gmail'];
/** smart = Q&A: matches the question (and its other wordings) even when phrased differently. */
export const MATCH_TYPES = ['smart', 'contains', 'exact', 'starts_with'];
export const RULE_SCHEDULES = ['always', 'business_hours', 'after_hours'];
export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

const hoursSchema = new mongoose.Schema({
  day: { type: String, enum: WEEKDAYS, required: true },
  open: { type: Boolean, default: true },
  start: { type: String, default: '10:00' },
  end: { type: String, default: '20:00' },
}, { _id: false });

const quickReplySchema = new mongoose.Schema({
  title: { type: String, trim: true, maxlength: 20, required: true },
  reply: { type: String, trim: true, maxlength: 1000, default: '' },
}, { _id: false });

const channelSchema = new mongoose.Schema({
  enabled: { type: Boolean, default: false },
  /** Display details only (page name, sender name…). Credentials live in the server .env file. */
  connection: { type: mongoose.Schema.Types.Mixed, default: {} },
  /** Channel-specific message settings (welcome text, comment replies, signature…). */
  messages: { type: mongoose.Schema.Types.Mixed, default: {} },
  quickReplies: { type: [quickReplySchema], default: [] },
  lastEventAt: { type: Date, default: null },
  /** Server-managed sync state (e.g. Gmail historyId and watch expiry). Never edited from the dashboard. */
  state: { type: mongoose.Schema.Types.Mixed, default: {} },
}, { _id: false, minimize: false });

const defaultHours = () => WEEKDAYS.map((day) => ({ day, open: day !== 'fri', start: '10:00', end: '20:00' }));

const automationSettingSchema = new mongoose.Schema({
  _id: { type: String, default: 'automation' },
  system: {
    enabled: { type: Boolean, default: false },
    timezone: { type: String, default: 'Asia/Dhaka' },
    businessHours: { type: [hoursSchema], default: defaultHours },
    welcomeMessage: { type: String, maxlength: 2000, default: 'Hello {{name}}! 👋 Thank you for contacting {{store}}. How can we help you today?' },
    awayMessage: { type: String, maxlength: 2000, default: 'Thank you for your message! Our team is currently offline. We are available {{hours}} and will reply as soon as we are back.' },
    fallbackMessage: { type: String, maxlength: 2000, default: 'Thank you for reaching out. A member of our team will get back to you shortly.' },
    sendWelcome: { type: Boolean, default: true },
    sendAway: { type: Boolean, default: true },
    sendFallback: { type: Boolean, default: true },
    replyDelaySeconds: { type: Number, min: 0, max: 60, default: 2 },
    cooldownMinutes: { type: Number, min: 0, max: 1440, default: 30 },
    welcomeResetHours: { type: Number, min: 1, max: 720, default: 24 },
    maxRepliesPerHour: { type: Number, min: 1, max: 100, default: 10 },
    signature: { type: String, maxlength: 300, default: '' },
    handoff: {
      enabled: { type: Boolean, default: true },
      keywords: { type: [String], default: ['agent', 'human', 'manager', 'call me'] },
      message: { type: String, maxlength: 2000, default: 'Sure! I am connecting you with a team member. Please wait a moment.' },
      pauseMinutes: { type: Number, min: 0, max: 10080, default: 120 },
      notifyEmail: { type: String, trim: true, lowercase: true, maxlength: 254, default: '' },
    },
    blockedContacts: { type: [String], default: [] },
  },
  channels: {
    messenger: { type: channelSchema, default: () => ({}) },
    whatsapp: { type: channelSchema, default: () => ({}) },
    instagram: { type: channelSchema, default: () => ({}) },
    gmail: { type: channelSchema, default: () => ({}) },
  },
}, { timestamps: true, minimize: false });

const automationRuleSchema = new mongoose.Schema({
  /** Keyword rule name, or the question for Smart Q&A. */
  name: { type: String, required: true, trim: true, maxlength: 200 },
  channels: { type: [{ type: String, enum: AUTOMATION_CHANNELS }], default: AUTOMATION_CHANNELS },
  matchType: { type: String, enum: MATCH_TYPES, default: 'contains' },
  /** Keywords, or (Smart Q&A) other ways customers ask the same question. */
  keywords: { type: [String], default: [] },
  response: { type: String, required: true, trim: true, maxlength: 2000 },
  /** Gmail only: subject used when this rule answers an email (empty = "Re: original subject"). */
  emailSubject: { type: String, trim: true, maxlength: 200, default: '' },
  schedule: { type: String, enum: RULE_SCHEDULES, default: 'always' },
  priority: { type: Number, min: 0, max: 1000, default: 10 },
  status: { type: String, enum: ['active', 'inactive'], default: 'active', index: true },
  hits: { type: Number, default: 0 },
  lastTriggeredAt: { type: Date, default: null },
}, { timestamps: true, toJSON: jsonOptions });

const automationLogSchema = new mongoose.Schema({
  channel: { type: String, enum: AUTOMATION_CHANNELS, required: true, index: true },
  contactId: { type: String, required: true, maxlength: 200 },
  contactName: { type: String, maxlength: 200, default: '' },
  incoming: { type: String, maxlength: 2000, default: '' },
  reply: { type: String, maxlength: 2000, default: '' },
  /** welcome | rule | away | fallback | handoff | skipped */
  kind: { type: String, maxlength: 20, default: 'rule' },
  rule: { type: mongoose.Schema.Types.ObjectId, ref: 'AutomationRule', default: null },
  status: { type: String, enum: ['sent', 'failed', 'skipped'], default: 'sent' },
  error: { type: String, maxlength: 500, default: '' },
}, { timestamps: true, toJSON: jsonOptions });
automationLogSchema.index({ channel: 1, contactId: 1, createdAt: -1 });
// Keep 90 days of history.
automationLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 3600 });

export const AutomationSetting = mongoose.model('AutomationSetting', automationSettingSchema);
export const AutomationRule = mongoose.model('AutomationRule', automationRuleSchema);
export const AutomationLog = mongoose.model('AutomationLog', automationLogSchema);
