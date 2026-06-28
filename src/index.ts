import express, { Request, Response } from 'express';
import dotenv from 'dotenv';
import { waitUntil } from '@vercel/functions';
import { extractTripDataFromText, extractTripDataFromImage } from './services/gemini';
import { upsertActiveTruck, uploadMediaBuffer } from './services/firebase';
import { downloadWhatsAppMedia } from './services/whatsapp';

dotenv.config();

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3000;
const VERIFY_TOKEN = process.env.VERIFY_TOKEN || 'my_secure_verify_token';

// Helper to deduce file extension
function getExtensionFromMimeType(mimeType: string): string {
  switch (mimeType) {
    case 'image/png': return 'png';
    case 'image/webp': return 'webp';
    case 'image/gif': return 'gif';
    case 'image/jpeg':
    default:
      return 'jpg';
  }
}

// Health Check Endpoint
app.get('/health', (req: Request, res: Response) => {
  res.status(200).send('OK');
});

/**
 * GET /webhook - Meta Webhook Verification
 * Meta WhatsApp Cloud API sends a GET request to verify the server's endpoint.
 * Requires matching 'hub.verify_token' and returning the 'hub.challenge'.
 */
app.get('/webhook', (req: Request, res: Response) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode && token) {
    if (mode === 'subscribe' && token === VERIFY_TOKEN) {
      console.log('Webhook successfully verified by Meta!');
      res.status(200).send(challenge);
    } else {
      console.warn('Webhook verification failed: Token mismatch.');
      res.sendStatus(403);
    }
  } else {
    res.sendStatus(400);
  }
});

/**
 * POST /webhook - Receive WhatsApp Webhook Events
 * Receives messages, status updates, and media notifications.
 * Parses incoming events, downloads media, processes with Gemini, and upserts into Firestore.
 */
app.post('/webhook', async (req: Request, res: Response) => {
  const body = req.body;

  console.log('Incoming webhook event payload:', JSON.stringify(body, null, 2));

  // Verify that this is a WhatsApp API notification
  if (body.object === 'whatsapp_business_account') {
    // Check if there are messages in the payload
    const entry = body.entry?.[0];
    const change = entry?.changes?.[0];
    const value = change?.value;
    const message = value?.messages?.[0];

    if (message) {
      const senderPhone = message.from;
      const messageId = message.id;
      const messageType = message.type;

      console.log('--- New WhatsApp Message Received ---');
      console.log(`Message ID: ${messageId}`);
      console.log(`Sender Phone: ${senderPhone}`);
      console.log(`Message Type: ${messageType}`);

      // We handle processing asynchronously to respond to Meta immediately (prevents retries)
      // but still capture errors gracefully
      const processingTask = (async () => {
        try {
          if (messageType === 'text') {
            const textBody = message.text?.body;
            if (!textBody) return;
            
            console.log(`Processing Text: "${textBody}"`);
            const extracted = await extractTripDataFromText(textBody);
            console.log('Extracted Data:', JSON.stringify(extracted, null, 2));

            if (extracted.truck_number) {
              await upsertActiveTruck(extracted.truck_number, {
                ...extracted,
                truck_number: extracted.truck_number,
                last_message_id: messageId,
                sender_phone: senderPhone,
              });
            } else {
              console.warn('Skipping Firestore upsert: No valid truck number could be extracted.');
            }

          } else if (messageType === 'image') {
            const mediaId = message.image?.id;
            const caption = message.image?.caption || '';
            if (!mediaId) return;

            console.log(`Processing Image. Media ID: ${mediaId}, Caption: "${caption}"`);

            // 1. Download image media from WhatsApp
            const { buffer, mimeType } = await downloadWhatsAppMedia(mediaId);
            const extension = getExtensionFromMimeType(mimeType);
            const filename = `whatsapp_img_${mediaId}.${extension}`;

            // 2. Upload downloaded media buffer to Firebase Cloud Storage
            console.log('Uploading media to Firebase Storage...');
            const storageUrl = await uploadMediaBuffer(buffer, filename, mimeType);
            console.log(`Media uploaded successfully. Public URL: ${storageUrl}`);

            // 3. Process image buffer + caption via Gemini Multimodal model
            console.log('Analyzing image with Gemini API...');
            const extracted = await extractTripDataFromImage(buffer, mimeType, caption);
            console.log('Extracted Multimodal Data:', JSON.stringify(extracted, null, 2));

            if (extracted.truck_number) {
              // 4. Upsert structured data and link the Cloud Storage URL
              await upsertActiveTruck(extracted.truck_number, {
                ...extracted,
                truck_number: extracted.truck_number,
                documents: [storageUrl],
                last_message_id: messageId,
                sender_phone: senderPhone,
              });
            } else {
              console.warn('Skipping Firestore upsert: No valid truck number could be extracted from image/caption.');
            }

          } else {
            console.log(`Unhandled message type received: ${messageType}`);
          }
        } catch (procError) {
          console.error('Error during message processing pipeline:', procError);
        }
      })();

      waitUntil(processingTask);
    }

    // Meta expects a prompt 200 OK status to avoid message retries
    res.status(200).send('EVENT_RECEIVED');
  } else {
    res.sendStatus(404);
  }
});

if (!process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
  });
}

module.exports = app;