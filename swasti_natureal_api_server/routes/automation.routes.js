import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { authenticate, requirePermission } from '../middlewares/auth.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import AppError from '../utils/AppError.js';
import { env } from '../config/env.js';
import { AUTOMATION_CHANNELS } from '../models/Automation.js';
import * as automation from '../services/automation.service.js';
import * as webhooks from '../services/channel-webhooks.service.js';
import * as inbox from '../services/social-inbox.service.js';
import { streamChannel } from '../services/chat-events.js';
import {
  automationChannelSchema, automationRuleSchema, automationRuleStatusSchema, automationSimulateSchema, automationSystemSchema,
  inboxReplySchema, inboxUpdateSchema, qaMatchSchema,
} from '../middlewares/automation-schemas.js';

/* ═════════════ Public webhooks (Meta + Google call the API server directly) ═════════════ */

export const automationRouter = Router();

const webhookLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 600,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (req, res) => res.status(429).json({ error: { message: 'Too many webhook requests' } }),
});

/** Webhooks must arrive over HTTPS in production (req.secure honours TRUST_PROXY behind nginx). */
function requireHttps(req, res, next) {
  if (env.nodeEnv === 'production' && !req.secure) return next(new AppError('HTTPS required', 403));
  return next();
}

const webhook = Router();
webhook.use(webhookLimiter, requireHttps);
webhook.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

// Gmail: Google Cloud Pub/Sub push with a Google-signed OIDC token.
webhook.post('/gmail', asyncHandler(async (req, res) => {
  if (!(await webhooks.verifyGmailPush(req.get('authorization')))) throw new AppError('Unauthorized', 401);
  res.status(204).end(); // acknowledge at once; Pub/Sub retries on failure
  webhooks.processGmailPush(req.body);
}));

// Meta: verify-token handshake (GET) and HMAC-signed events (POST).
webhook.get('/:channel', (req, res, next) => {
  if (!webhooks.META_CHANNELS.includes(req.params.channel)) return next(new AppError('Not found', 404));
  try {
    return res.type('text/plain').send(webhooks.verifyMetaSubscription(req.params.channel, req.query));
  } catch (error) {
    return next(error);
  }
});
webhook.post('/:channel', (req, res, next) => {
  const { channel } = req.params;
  if (!webhooks.META_CHANNELS.includes(channel)) return next(new AppError('Not found', 404));
  if (!webhooks.verifyMetaSignature(channel, req.rawBody, req.get('x-hub-signature-256'))) return next(new AppError('Invalid signature', 401));
  res.sendStatus(200); // Meta expects a fast 200; work continues in the background
  webhooks.processMetaWebhook(channel, req.body).catch((error) => console.error('[webhook]', error));
  return undefined;
});
automationRouter.use('/webhooks', webhook);

/* ═════════════ Automation settings (automation.manage) ═════════════ */

const settings = Router();
settings.use(authenticate, requirePermission('automation.manage'));

settings.get('/', asyncHandler(async (req, res) => res.json({ data: await automation.getAutomationConfig() })));
settings.get('/stats', asyncHandler(async (req, res) => res.json({ data: await automation.getStats() })));
settings.put('/system', validate(automationSystemSchema), asyncHandler(async (req, res) => {
  res.json({ data: await automation.updateSystem(req.validated.body) });
}));
settings.put('/channels/:channel', (req, res, next) => {
  if (!AUTOMATION_CHANNELS.includes(req.params.channel)) return next(new AppError('Unknown channel', 404));
  return validate(automationChannelSchema(req.params.channel))(req, res, next);
}, asyncHandler(async (req, res) => {
  res.json({ data: await automation.updateChannel(req.params.channel, req.validated.body) });
}));
settings.post('/channels/gmail/watch', asyncHandler(async (req, res) => res.json({ data: await automation.restartGmailWatch() })));
settings.post('/simulate', validate(automationSimulateSchema), asyncHandler(async (req, res) => {
  res.json({ data: await automation.simulate(req.validated.body) });
}));
settings.post('/qa/match', validate(qaMatchSchema), asyncHandler(async (req, res) => {
  res.json({ data: await automation.matchQuestion(req.validated.body) });
}));
settings.get('/rules', asyncHandler(async (req, res) => res.json({ data: await automation.listRules(req.query) })));
settings.post('/rules', validate(automationRuleSchema), asyncHandler(async (req, res) => {
  res.status(201).json({ data: await automation.createRule(req.validated.body) });
}));
settings.put('/rules/:id', validate(automationRuleSchema), asyncHandler(async (req, res) => {
  res.json({ data: await automation.updateRule(req.params.id, req.validated.body) });
}));
settings.patch('/rules/:id/status', validate(automationRuleStatusSchema), asyncHandler(async (req, res) => {
  res.json({ data: await automation.updateRule(req.params.id, req.validated.body) });
}));
settings.delete('/rules/:id', asyncHandler(async (req, res) => {
  await automation.deleteRule(req.params.id);
  res.status(204).end();
}));
settings.get('/logs', asyncHandler(async (req, res) => res.json({ data: await automation.listLogs(req.query) })));
automationRouter.use(settings);

/* ═════════════ Customer inbox (inbox.manage) ═════════════ */

export const inboxRouter = Router();
inboxRouter.use(authenticate, requirePermission('inbox.manage'));

inboxRouter.get('/stream', (req, res) => streamChannel(req, res, 'social'));
inboxRouter.get('/unread', asyncHandler(async (req, res) => res.json({ data: await inbox.unreadSummary() })));
inboxRouter.get('/conversations', asyncHandler(async (req, res) => res.json({ data: await inbox.listConversations(req.query) })));
inboxRouter.get('/conversations/:id', asyncHandler(async (req, res) => res.json({ data: await inbox.getConversation(req.params.id, req.query) })));
inboxRouter.patch('/conversations/:id', validate(inboxUpdateSchema), asyncHandler(async (req, res) => {
  res.json({ data: await inbox.updateConversation(req.params.id, req.validated.body, req.user) });
}));
inboxRouter.post('/conversations/:id/read', asyncHandler(async (req, res) => res.json({ data: await inbox.markRead(req.params.id) })));
inboxRouter.post('/conversations/:id/messages', validate(inboxReplySchema), asyncHandler(async (req, res) => {
  res.status(201).json({ data: await inbox.agentReply(req.params.id, req.validated.body, req.user) });
}));
