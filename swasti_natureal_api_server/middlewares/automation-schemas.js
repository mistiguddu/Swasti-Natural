import { z } from 'zod';
import { AUTOMATION_CHANNELS, MATCH_TYPES, RULE_SCHEDULES, WEEKDAYS } from '../models/Automation.js';

const text = (max) => z.preprocess((value) => (value == null ? '' : String(value)), z.string().trim().max(max));
const bool = z.preprocess((value) => value === true || value === 'true' || value === 1 || value === '1', z.boolean());
const int = (min, max) => z.preprocess((value) => (value === '' || value == null ? min : Number(value)), z.number().int().min(min).max(max));
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');
const list = (max, count = 50) => z.array(z.string().trim().max(max)).max(count).default([]).transform((items) => [...new Set(items.filter(Boolean))]);
const optionalEmail = z.preprocess((value) => (value == null ? '' : String(value).trim()), z.union([z.literal(''), z.string().email('Enter a valid email')]));

const timezoneSchema = z.string().trim().max(64).refine((value) => {
  try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; } catch { return false; }
}, 'Unknown time zone');

export const automationSystemSchema = z.object({
  body: z.object({
    enabled: bool,
    timezone: timezoneSchema,
    businessHours: z.array(z.object({ day: z.enum(WEEKDAYS), open: bool, start: time, end: time })).length(7),
    welcomeMessage: text(2000),
    awayMessage: text(2000),
    fallbackMessage: text(2000),
    sendWelcome: bool,
    sendAway: bool,
    sendFallback: bool,
    replyDelaySeconds: int(0, 60),
    cooldownMinutes: int(0, 1440),
    welcomeResetHours: int(1, 720),
    maxRepliesPerHour: int(1, 100),
    signature: text(300),
    handoff: z.object({
      enabled: bool,
      keywords: list(60),
      message: text(2000),
      pauseMinutes: int(0, 10080),
      notifyEmail: optionalEmail,
    }),
    blockedContacts: list(200, 500),
  }),
});

const quickReplies = z.array(z.object({ title: z.string().trim().min(1, 'Required').max(20), reply: text(1000) })).max(13).default([]);

/** Allowed fields per channel. Anything else in the request is dropped. */
const CHANNEL_SHAPES = {
  messenger: {
    connection: z.object({ pageName: text(120) }),
    messages: z.object({
      welcomeMessage: text(2000), awayMessage: text(2000), greetingText: text(160),
      replyToComments: bool, commentReplyMessage: text(1000), privateReplyMessage: text(1000),
    }),
  },
  whatsapp: {
    connection: z.object({ businessName: text(120), displayPhoneNumber: text(30) }),
    messages: z.object({
      welcomeMessage: text(2000), awayMessage: text(2000), sendReadReceipts: bool,
    }),
  },
  instagram: {
    connection: z.object({ username: text(60) }),
    messages: z.object({
      welcomeMessage: text(2000), awayMessage: text(2000),
      replyToComments: bool, commentReplyMessage: text(1000), privateReplyMessage: text(1000),
      storyReplyMessage: text(1000), storyMentionMessage: text(1000),
    }),
  },
  gmail: {
    connection: z.object({ senderName: text(100) }),
    messages: z.object({
      welcomeMessage: text(2000), awayMessage: text(2000), subjectPrefix: text(20), signature: text(1000),
      ccAddress: optionalEmail, onlyFirstEmail: bool, skipNoReply: bool, skipSenders: list(254, 200), applyLabel: text(60),
    }),
  },
};

export function automationChannelSchema(channel) {
  const shape = CHANNEL_SHAPES[channel];
  return z.object({
    body: z.object({
      enabled: bool,
      connection: shape.connection,
      messages: shape.messages,
      quickReplies: channel === 'gmail' ? z.array(z.any()).max(0).default([]) : quickReplies,
    }),
  });
}

export const automationRuleSchema = z.object({
  body: z.object({
    name: z.string().trim().min(2, 'At least 2 characters').max(200),
    channels: z.array(z.enum(AUTOMATION_CHANNELS)).min(1, 'Pick at least one channel'),
    matchType: z.enum(MATCH_TYPES).default('contains'),
    keywords: list(200, 50),
    response: z.string().trim().min(1, 'Required').max(2000),
    emailSubject: text(200),
    schedule: z.enum(RULE_SCHEDULES).default('always'),
    priority: int(0, 1000),
    status: z.enum(['active', 'inactive']).default('active'),
  }).refine((value) => value.matchType === 'smart' || value.keywords.length > 0, { message: 'Add at least one keyword', path: ['keywords'] }),
});

export const qaMatchSchema = z.object({
  body: z.object({ text: z.string().trim().min(1, 'Type a question').max(2000), channel: z.enum(AUTOMATION_CHANNELS).default('messenger') }),
});

export const automationRuleStatusSchema = z.object({ body: z.object({ status: z.enum(['active', 'inactive']) }) });

export const automationSimulateSchema = z.object({
  body: z.object({
    channel: z.enum(AUTOMATION_CHANNELS),
    text: z.string().trim().min(1, 'Type a message').max(2000),
    contactName: text(100),
    firstContact: bool,
  }),
});


export const inboxReplySchema = z.object({
  body: z.object({ text: z.string().trim().min(1, 'Type a message').max(4000) }),
});

export const inboxUpdateSchema = z.object({
  body: z.object({
    status: z.enum(['open', 'closed']).optional(),
    botPaused: z.boolean().optional(),
    blocked: z.boolean().optional(),
  }).refine((value) => Object.values(value).some((item) => item !== undefined), 'Nothing to update'),
});

/** Live (socket.io) business-hours update from the Automation System page. */
export const businessHoursUpdateSchema = z.object({
  timezone: timezoneSchema,
  businessHours: z.array(z.object({ day: z.enum(WEEKDAYS), open: bool, start: time, end: time })).length(7)
    .refine((days) => new Set(days.map((slot) => slot.day)).size === 7, 'Each day must appear once'),
});
