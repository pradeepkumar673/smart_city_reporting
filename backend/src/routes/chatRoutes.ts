/**
 * =============================================================
 * src/routes/chatRoutes.ts – AI Chatbot Routes
 * =============================================================
 * Feature #6: Groq-powered contextual AI chatbot
 * Feature #12: Voice-only reporting mode (transcript processing)
 * Feature #10: Multilingual support (en/ta)
 *
 * ROUTES:
 *  POST /api/chat             – Main chat endpoint
 *  GET  /api/chat/suggestions – Quick-action suggestion chips
 *
 * Rate limited to 20 requests per 15 minutes (AI quota protection)
 * =============================================================
 */

import { Router } from 'express';
import { handleChat, getChatSuggestions } from '../controllers/chatController';
import { protect } from '../middleware/auth';
import { aiLimiter } from '../middleware/rateLimiter';

const router = Router();

// POST /api/chat – AI chatbot (Feature #6 + #12)
// Requires auth so chatbot can personalize by user role + language
// aiLimiter: 20 requests per 15 min (Groq free tier protection)
router.post('/', protect, aiLimiter, handleChat);

// GET /api/chat/suggestions – Role-based quick-action suggestions
router.get('/suggestions', protect, getChatSuggestions);

export default router;
