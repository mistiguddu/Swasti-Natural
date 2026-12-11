import mongoose from 'mongoose';
import { jsonOptions } from './shared.js';
import { AUTOMATION_CHANNELS } from './Automation.js';

/**
 * One conversation per customer per channel. `externalUserId` is the channel's own id for the
 * customer: Messenger PSID, Instagram IGSID, WhatsApp phone (wa_id) or the sender's email address.
 */
const conversationSchema = new mongoose.Schema({
  channel: { type: String, enum: AUTOMATION_CHANNELS, required: true },
  externalUserId: { type: String, required: true, maxlength: 254 },
  customer: {
    name: { type: String, trim: true, maxlength: 200, default: '' },
    username: { type: String, trim: true, maxlength: 100, default: '' },
    phone: { type: String, trim: true, maxlength: 40, default: '' },
    email: { type: String, trim: true, lowercase: true, maxlength: 254, default: '' },
    avatar: { type: String, maxlength: 2000, default: '' },
  },
  profileFetchedAt: { type: Date, default: null },
  status: { type: String, enum: ['open', 'closed'], default: 'open', index: true },
  /** Blocked customers: messages are still stored for the record, but never answered or counted as unread. */
  blocked: { type: Boolean, default: false, index: true },
  blockedAt: { type: Date, default: null },
  blockedBy: { type: String, maxlength: 100, default: '' },
  unread: { type: Number, default: 0, min: 0 },
  messageCount: { type: Number, default: 0 },
  lastMessage: {
    text: { type: String, maxlength: 300, default: '' },
    direction: { type: String, enum: ['in', 'out'], default: 'in' },
  },
  lastMessageAt: { type: Date, default: Date.now },
  /** Last customer message: Meta only allows free replies within 24 hours of it. */
  lastInboundAt: { type: Date, default: null },
  /** The bot stays quiet until then (set when a team member replies or a handoff is requested). */
  botPausedUntil: { type: Date, default: null },
  /** Gmail: thread + headers of the latest customer email, used to reply in the same thread. */
  email: {
    threadId: { type: String, maxlength: 100, default: '' },
    subject: { type: String, maxlength: 300, default: '' },
    messageIdHeader: { type: String, maxlength: 500, default: '' },
    references: { type: String, maxlength: 4000, default: '' },
  },
}, { timestamps: true, toJSON: jsonOptions });
conversationSchema.index({ channel: 1, externalUserId: 1 }, { unique: true });
conversationSchema.index({ channel: 1, lastMessageAt: -1 });

const messageSchema = new mongoose.Schema({
  conversation: { type: mongoose.Schema.Types.ObjectId, ref: 'SocialConversation', required: true, index: true },
  channel: { type: String, enum: AUTOMATION_CHANNELS, required: true },
  direction: { type: String, enum: ['in', 'out'], required: true },
  /** customer · bot (automation) · agent (dashboard) · page (sent from Meta Business Suite / Gmail directly) */
  sender: { type: String, enum: ['customer', 'bot', 'agent', 'page'], required: true },
  agent: {
    id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    name: { type: String, maxlength: 100, default: '' },
  },
  text: { type: String, maxlength: 20000, default: '' },
  subject: { type: String, maxlength: 300, default: '' },
  attachments: {
    type: [new mongoose.Schema({
      type: { type: String, maxlength: 30, default: 'file' },
      url: { type: String, maxlength: 2000, default: '' },
      name: { type: String, maxlength: 200, default: '' },
    }, { _id: false })],
    default: [],
  },
  /** The channel's id for this message (Meta mid / WhatsApp wamid / Gmail id). Unique → webhook retries are ignored. */
  externalId: { type: String, maxlength: 300 },
  automationKind: { type: String, maxlength: 20, default: '' },
  status: { type: String, enum: ['received', 'sent', 'delivered', 'read', 'failed'], default: 'received' },
  error: { type: String, maxlength: 500, default: '' },
}, { timestamps: true, toJSON: jsonOptions });
messageSchema.index({ channel: 1, externalId: 1 }, { unique: true, partialFilterExpression: { externalId: { $type: 'string' } } });
messageSchema.index({ conversation: 1, createdAt: -1 });

export const SocialConversation = mongoose.model('SocialConversation', conversationSchema);
export const SocialMessage = mongoose.model('SocialMessage', messageSchema);
