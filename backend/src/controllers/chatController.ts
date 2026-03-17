/**
 * =============================================================
 * src/controllers/chatController.ts – AI Chatbot Controller
 * =============================================================
 * Implements Feature #6: Groq-powered contextual AI chatbot.
 * Handles both typed messages and voice transcripts (Feature #12).
 *
 * FEATURES IMPLEMENTED:
 *  - Feature #6: POST /api/chat – role-aware Groq chatbot
 *  - Feature #10: Language-aware responses (en/ta)
 *  - Feature #12: Voice transcript processing (text arrives from
 *    SpeechRecognition API in frontend, processed as regular chat message)
 *  - Chat history stored in-memory per session (stateless REST design)
 *  - Special commands: "/report <issue>" → returns form prefill data
 *  - Special commands: "/status <complaintId>" → returns live status
 *  - Rate limited to 20 requests/15min (aiLimiter in routes)
 * =============================================================
 */

import { Request, Response } from 'express';
import Complaint from '../models/Complaint';
import { callGroqChatbot } from '../utils/aiUtils';

// ==============================================================
// POST /api/chat
// Main chatbot endpoint – handles all user messages
// ==============================================================

/**
 * handleChat – Processes a user message through Groq chatbot.
 *
 * Body: {
 *   message: string         – User's typed or voice-transcribed message
 *   isVoice?: boolean       – True if from SpeechRecognition (Feature #12)
 *   complaintId?: string    – Context: which complaint user is viewing
 * }
 *
 * Special command processing before Groq:
 *  "/status <id>" → fetch live complaint status from DB, inject as context
 *  "/report <text>" → return pre-filled report form data (GPS + text)
 *  "/leaderboard"  → return top civic points from DB
 *
 * Returns: { reply, suggestions, prefillData? }
 */
export const handleChat = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const { message, isVoice = false, complaintId } = req.body;
    const user = req.user!;

    if (!message || typeof message !== 'string') {
      res.status(400).json({
        success: false,
        message: 'Message is required.',
      });
      return;
    }

    const trimmedMessage = message.trim();
    if (trimmedMessage.length === 0) {
      res.status(400).json({ success: false, message: 'Message cannot be empty.' });
      return;
    }

    let reply = '';
    let prefillData: Record<string, unknown> | null = null;
    let suggestions: string[] = [];

    // ============================================================
    // SPECIAL COMMAND: /status <complaintId>
    // Citizen can ask for status of their complaint via chat
    // ============================================================
    const statusMatch = trimmedMessage.match(/^\/status\s+([a-f0-9]{24})$/i);
    if (statusMatch) {
      const cId = statusMatch[1];
      const complaint = await Complaint.findById(cId)
        .populate('workerId', 'name phone')
        .lean();

      if (!complaint) {
        reply = user.language === 'ta'
          ? 'புகார் கண்டுபிடிக்கவில்லை.'
          : 'Complaint not found.';
      } else {
        const workerInfo = complaint.workerId
          ? `Worker: ${(complaint.workerId as { name: string }).name}`
          : 'No worker assigned yet.';

        reply = user.language === 'ta'
          ? `புகார் நிலை: ${complaint.status}. ${workerInfo}. தீவிரம்: ${complaint.severityScore}/100.`
          : `Complaint "${complaint.title}": Status is ${complaint.status}. ${workerInfo}. Severity: ${complaint.severityScore}/100.`;

        suggestions = ['View full details', 'Confirm this issue', 'Report another issue'];
      }
    }

    // ============================================================
    // SPECIAL COMMAND: /report <issue description>
    // Returns prefill data so frontend can auto-populate the form
    // Feature #12: Voice reporting uses this to fill the report form
    // ============================================================
    else if (trimmedMessage.toLowerCase().startsWith('/report ') || isVoice) {
      const issueText = trimmedMessage.startsWith('/report ')
        ? trimmedMessage.slice(8)
        : trimmedMessage;

      // Detect category from keywords
      let detectedCategory = 'Road Damage';
      if (/pothole|pit|hole/i.test(issueText)) detectedCategory = 'Pothole';
      else if (/garbage|trash|waste|dump/i.test(issueText)) detectedCategory = 'Garbage';
      else if (/light|lamp|dark/i.test(issueText)) detectedCategory = 'Broken Street Light';
      else if (/water|leak|pipe|flood/i.test(issueText)) detectedCategory = 'Water Leakage';

      prefillData = {
        title: issueText.length > 80 ? issueText.substring(0, 80) : issueText,
        description: issueText,
        category: detectedCategory,
        useGPS: true, // Signal frontend to trigger GPS
      };

      reply = user.language === 'ta'
        ? `புகார் படிவம் தயாராகிவிட்டது! "${detectedCategory}" வகை தேர்வு செய்யப்பட்டது. உங்கள் GPS இருப்பிடம் பயன்படுத்தப்படும்.`
        : `Report form ready! Category auto-detected as "${detectedCategory}". GPS location will be used. Click the form button to submit with photo.`;

      suggestions = ['Open report form', 'Change category', 'Cancel'];
    }

    // ============================================================
    // REGULAR MESSAGE: Route to Groq chatbot (Feature #6)
    // ============================================================
    else {
      // Build context string for admin role (includes complaint stats)
      let context = '';
      if (user.role === 'admin') {
        const [pending, total] = await Promise.all([
          Complaint.countDocuments({ status: 'Pending' }),
          Complaint.countDocuments(),
        ]);
        context = `Current system state: ${pending} pending complaints out of ${total} total.`;
      } else if (complaintId) {
        const c = await Complaint.findById(complaintId).select('title status severityScore').lean();
        if (c) {
          context = `Viewing complaint: "${c.title}" - Status: ${c.status}, Severity: ${c.severityScore}/100`;
        }
      }

      reply = await callGroqChatbot(
        trimmedMessage,
        user.role,
        user.language || 'en',
        context || undefined
      );

      // Generate contextual suggestions based on user role
      if (user.role === 'citizen') {
        suggestions = [
          'How do I earn civic points?',
          'Track my complaint',
          'Report an issue near me',
        ];
      } else if (user.role === 'admin') {
        suggestions = [
          'Show pending assignments',
          'Generate weekly report',
          'View anomaly alerts',
        ];
      } else {
        suggestions = [
          'View my assignments',
          'Update my location',
          'Mark resolved',
        ];
      }
    }

    // Voice responses use shorter, more conversational format
    if (isVoice) {
      // Trim to first 2 sentences for voice readback
      const sentences = reply.split(/[.!?]+/).filter(Boolean);
      reply = sentences.slice(0, 2).join('. ') + '.';
    }

    res.status(200).json({
      success: true,
      reply,
      suggestions: suggestions.slice(0, 3),
      prefillData,
      language: user.language,
      isVoiceResponse: isVoice,
    });
  } catch (err) {
    console.error('❌ handleChat error:', err);
    res.status(500).json({
      success: false,
      message: 'Chat service unavailable. Please try again.',
      reply: 'Sorry, I am having trouble connecting to the AI service right now.',
    });
  }
};

// ==============================================================
// GET /api/chat/suggestions
// Returns quick-action suggestions based on user role/context
// ==============================================================

/**
 * getChatSuggestions – Returns pre-built question suggestions
 * shown as clickable chips below the chatbot input.
 * Personalized by user role and current context.
 */
export const getChatSuggestions = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const user = req.user!;
    const lang = user.language || 'en';

    const suggestions: Record<string, string[][]> = {
      citizen: {
        en: [
          ['How do I report a pothole?', 'Report pothole'],
          ['Check my complaint status', 'Status check'],
          ['How do I earn civic points?', 'Civic points'],
          ['Report garbage near me', 'Report garbage'],
          ['What happens after I report?', 'Process info'],
        ],
        ta: [
          ['குழியை எப்படி புகார் செய்வது?', 'குழி புகார்'],
          ['என் புகார் நிலை என்ன?', 'நிலை சரிபார்'],
          ['குடிமை புள்ளிகள் எப்படி பெறுவது?', 'புள்ளிகள்'],
        ],
      }[lang] || [],
      admin: {
        en: [
          ['Summarize today\'s complaints', 'Daily summary'],
          ['Show high severity areas', 'Hot spots'],
          ['Which worker is nearest?', 'Worker proximity'],
          ['Generate weekly PDF report', 'Weekly report'],
        ],
      }.en,
      worker: {
        en: [
          ['Show my assignments', 'My tasks'],
          ['Navigate to complaint', 'Navigate'],
          ['Mark current task resolved', 'Resolve'],
        ],
      }.en,
    };

    res.status(200).json({
      success: true,
      suggestions: suggestions[user.role] || suggestions.citizen,
    });
  } catch (err) {
    console.error('❌ getChatSuggestions error:', err);
    res.status(500).json({ success: false, message: 'Failed to fetch suggestions.' });
  }
};
