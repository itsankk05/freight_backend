import { GoogleGenAI } from '@google/genai';

// Initialize the Google Gen AI client.
// It will automatically pick up GEMINI_API_KEY from the environment.
const ai = new GoogleGenAI({});

// Model definition conforming to the platform rules
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

export interface ExtractedTripData {
  truck_number: string | null;
  transporter_name: string | null;
  buyer_firm: string | null;
  status: 'Booked' | 'Loaded' | 'In_Transit' | 'Unloaded' | 'Billed';
  driver_number: string | null;
}

const SYSTEM_INSTRUCTION = `
You are an expert logistics coordinator and AI parsing agent for an Indian logistics business.
Your sole task is to analyze unstructured WhatsApp messages (often forwarded and written in a mix of Hindi, Hinglish, and English) and extract structured logistics details.

Analyze the message content carefully using these guidelines:

1. Truck Number Parsing:
- Indian truck registration numbers typically follow formats like XX-00-XX-0000, XX00XX0000, or XX 00 XX 0000 (e.g., UP80BT1234, DL 1CA 5678, HR-55-A-9999).
- ALWAYS clean and normalize the truck number: convert to UPPERCASE and remove all spaces, hyphens, and special characters (e.g., "UP 80-BT 1234" -> "UP80BT1234").
- If no truck number is found, return null.

2. Status Mapping Rules (Mandatory Mapping):
Map informal descriptions, slang, or operational updates to exactly ONE of the following strict status values:
- 'Booked': Message references booking, reserving, or assigning a truck (e.g., "gadi book ho gayi", "booked a truck", "UP80BT1234 is assigned", "order confirmed").
- 'Loaded': Message references completion of loading at the source/factory (e.g., "loading ho gayi", "maal load ho gaya", "bilty ban gayi", "loading done").
- 'In_Transit': Message references that the truck has departed, is on the way, or gives a current transit location (e.g., "gadi nikal gayi", "crossed toll", "on the way", "raste me h", "dispatched", "left plant").
- 'Unloaded': Message references reaching the destination or completing unloading (e.g., "gadi pahunch gayi", "khali ho gayi", "unloaded", "unloading done", "delivered", "material received").
- 'Billed': Message references invoice generation, receipt submission, or payment clearance (e.g., "billing clear", "paisa clear", "bill ban gaya", "invoice submitted", "billed").

If no clear status can be deduced, default to 'Booked'.

3. Business Entities:
- 'transporter_name': Identify the transport company, contractor, or provider supplying the vehicle (e.g., "Sharma Transport", "Vikas Roadlines"). If not mentioned, return null.
- 'buyer_firm': Identify the destination company, factory, or customer receiving the goods (e.g., "Tata Steel", "Adani Wilmar", "Shree Cement", "Ankit Traders"). If not mentioned, return null.

4. Driver Number:
- 'driver_number': Look for a 10-digit mobile number associated with the driver. Clean any non-digits (e.g., "+91", spaces, hyphens) to return only the digits or return null if not found.
`;

/**
 * Sends unstructured text to the Gemini API to extract structured trip/truck data.
 * Uses Gemini's Structured Outputs (JSON Schema) to guarantee the output structure.
 * 
 * @param text The raw text message received from WhatsApp.
 * @returns A promise resolving to the structured ExtractedTripData object.
 */
export async function extractTripDataFromText(text: string): Promise<ExtractedTripData> {
  try {
    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: text,
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        temperature: 0.1, // Low temperature for high extraction accuracy and consistency
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            truck_number: {
              type: 'STRING',
              description: 'The normalized, uppercase, spacing-free Indian truck number (e.g., UP80BT1234). Null if not found.',
            },
            transporter_name: {
              type: 'STRING',
              description: 'The name of the transport company supplying the truck. Null if not found.',
            },
            buyer_firm: {
              type: 'STRING',
              description: 'The name of the company or buyer receiving the cargo. Null if not found.',
            },
            status: {
              type: 'STRING',
              enum: ['Booked', 'Loaded', 'In_Transit', 'Unloaded', 'Billed'],
              description: 'The mapped operational status of the trip/truck.',
            },
            driver_number: {
              type: 'STRING',
              description: 'The 10-digit driver phone number. Null if not found.',
            },
          },
          required: ['truck_number', 'status'],
        },
      },
    });

    const responseText = response.text;
    if (!responseText) {
      throw new Error('Gemini returned an empty response.');
    }

    const parsedData: ExtractedTripData = JSON.parse(responseText);
    return parsedData;
  } catch (error) {
    console.error('Error extracting trip data from Gemini:', error);
    throw error;
  }
}

/**
 * Sends an image buffer along with an optional caption text to Gemini API to extract structured trip/truck data.
 * Useful for extracting biltys, invoices, delivery receipts, etc.
 * 
 * @param imageBuffer The binary buffer of the image.
 * @param mimeType The mime type of the image (e.g. image/jpeg, image/png).
 * @param caption Optional text caption that was sent alongside the image.
 * @returns A promise resolving to the structured ExtractedTripData object.
 */
export async function extractTripDataFromImage(
  imageBuffer: Buffer,
  mimeType: string,
  caption?: string
): Promise<ExtractedTripData> {
  try {
    const base64Data = imageBuffer.toString('base64');
    
    // Construct the prompt content
    const contents: any[] = [
      {
        inlineData: {
          mimeType: mimeType,
          data: base64Data,
        },
      },
    ];

    if (caption) {
      contents.push(caption);
    } else {
      contents.push('Extract logistics details from this document image.');
    }

    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: contents,
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        temperature: 0.1,
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            truck_number: {
              type: 'STRING',
              description: 'The normalized, uppercase, spacing-free Indian truck number (e.g., UP80BT1234). Null if not found.',
            },
            transporter_name: {
              type: 'STRING',
              description: 'The name of the transport company supplying the truck. Null if not found.',
            },
            buyer_firm: {
              type: 'STRING',
              description: 'The name of the company or buyer receiving the cargo. Null if not found.',
            },
            status: {
              type: 'STRING',
              enum: ['Booked', 'Loaded', 'In_Transit', 'Unloaded', 'Billed'],
              description: 'The mapped operational status of the trip/truck.',
            },
            driver_number: {
              type: 'STRING',
              description: 'The 10-digit driver phone number. Null if not found.',
            },
          },
          required: ['truck_number', 'status'],
        },
      },
    });

    const responseText = response.text;
    if (!responseText) {
      throw new Error('Gemini returned an empty response.');
    }

    const parsedData: ExtractedTripData = JSON.parse(responseText);
    return parsedData;
  } catch (error) {
    console.error('Error extracting trip data from image via Gemini:', error);
    throw error;
  }
}

