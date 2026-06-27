import axios from 'axios';

const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN;

interface WhatsAppMediaMetadata {
  url: string;
  mime_type: string;
  id: string;
}

/**
 * Downloads a media file from WhatsApp Cloud API using its media ID.
 * 
 * @param mediaId The ID of the media received in the webhook.
 * @returns A promise resolving to an object containing the image buffer and its mimeType.
 */
export async function downloadWhatsAppMedia(mediaId: string): Promise<{ buffer: Buffer; mimeType: string }> {
  if (!WHATSAPP_TOKEN) {
    throw new Error('WHATSAPP_TOKEN is not configured in environment variables.');
  }

  try {
    console.log(`Fetching WhatsApp media metadata for ID: ${mediaId}`);
    
    // Step 1: Get the media download URL from Meta Graph API
    const metadataResponse = await axios.get<WhatsAppMediaMetadata>(
      `https://graph.facebook.com/v20.0/${mediaId}`,
      {
        headers: {
          Authorization: `Bearer ${WHATSAPP_TOKEN}`,
        },
      }
    );

    const downloadUrl = metadataResponse.data.url;
    const mimeType = metadataResponse.data.mime_type;

    if (!downloadUrl) {
      throw new Error(`Failed to retrieve download URL for media ID: ${mediaId}`);
    }

    console.log(`Downloading media binary from: ${downloadUrl}`);

    // Step 2: Download the binary file buffer using the retrieved URL
    const binaryResponse = await axios.get(downloadUrl, {
      headers: {
        Authorization: `Bearer ${WHATSAPP_TOKEN}`,
      },
      responseType: 'arraybuffer',
    });

    const buffer = Buffer.from(binaryResponse.data);

    return {
      buffer,
      mimeType,
    };
  } catch (error: any) {
    console.error('Error downloading media from WhatsApp:', error.message || error);
    if (error.response) {
      console.error('Meta API response error details:', JSON.stringify(error.response.data, null, 2));
    }
    throw error;
  }
}
