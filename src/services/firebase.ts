import * as admin from 'firebase-admin';

function getFirebaseCredential(): admin.credential.Credential | undefined {
  const serviceAccountKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  if (!serviceAccountKey) {
    return undefined;
  }

  const rawKey = serviceAccountKey.trim().startsWith('{')
    ? serviceAccountKey
    : Buffer.from(serviceAccountKey, 'base64').toString('utf8');
  const serviceAccount = JSON.parse(rawKey);

  if (serviceAccount.private_key) {
    serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, '\n');
  }

  return admin.credential.cert(serviceAccount);
}

// Initialize Firebase Admin SDK
// It automatically initializes with Application Default Credentials on Google Cloud Run,
// via GOOGLE_APPLICATION_CREDENTIALS locally, or via FIREBASE_SERVICE_ACCOUNT_KEY on Vercel.
if (admin.apps.length === 0) {
  const credential = getFirebaseCredential();

  admin.initializeApp({
    ...(credential ? { credential } : {}),
    projectId: process.env.FIREBASE_PROJECT_ID,
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET || `${process.env.FIREBASE_PROJECT_ID}.appspot.com`,
  });
}

export const db = admin.firestore();
export const storage = admin.storage();

export interface TruckDocument {
  truck_number: string;
  transporter_name: string | null;
  buyer_firm: string | null;
  status: 'Booked' | 'Loaded' | 'In_Transit' | 'Unloaded' | 'Billed';
  driver_number: string | null;
  last_updated: admin.firestore.Timestamp | admin.firestore.FieldValue;
  documents: string[]; // List of URLs (biltys, image notes, etc.)
  last_message_id: string;
  sender_phone: string;
}

/**
 * Upserts a truck document in the active_trucks collection.
 * Merges existing data if the truck already exists, and appends any new documents.
 */
export async function upsertActiveTruck(
  truckNumber: string,
  data: Partial<TruckDocument> & { last_message_id: string; sender_phone: string }
): Promise<void> {
  const normalizedTruckNumber = truckNumber.toUpperCase().replace(/[\s-]/g, '');
  const docRef = db.collection('active_trucks').doc(normalizedTruckNumber);

  await db.runTransaction(async (transaction) => {
    const doc = await transaction.get(docRef);

    const baseUpdate: any = {
      ...data,
      truck_number: normalizedTruckNumber,
      last_updated: admin.firestore.FieldValue.serverTimestamp(),
    };

    if (doc.exists) {
      const existingData = doc.data() as TruckDocument;
      
      // If new documents are provided, merge/append them to existing ones without duplication
      if (data.documents && data.documents.length > 0) {
        const mergedDocs = Array.from(new Set([...(existingData.documents || []), ...data.documents]));
        baseUpdate.documents = mergedDocs;
      }

      // Merge other fields - if fields in update are null/undefined, preserve original unless explicitly updated
      transaction.update(docRef, baseUpdate);
      console.log(`Updated active truck: ${normalizedTruckNumber}`);
    } else {
      // Create new document
      const newTruck: TruckDocument = {
        truck_number: normalizedTruckNumber,
        transporter_name: data.transporter_name ?? null,
        buyer_firm: data.buyer_firm ?? null,
        status: data.status ?? 'Booked',
        driver_number: data.driver_number ?? null,
        last_updated: admin.firestore.FieldValue.serverTimestamp(),
        documents: data.documents || [],
        last_message_id: data.last_message_id,
        sender_phone: data.sender_phone,
      };
      transaction.set(docRef, newTruck);
      console.log(`Created active truck: ${normalizedTruckNumber}`);
    }
  });
}

/**
 * Uploads an image buffer directly to Cloud Storage and returns the public or signed URL.
 */
export async function uploadMediaBuffer(
  buffer: Buffer,
  filename: string,
  mimeType: string
): Promise<string> {
  const bucket = storage.bucket();
  const file = bucket.file(`whatsapp_media/${Date.now()}_${filename}`);

  await file.save(buffer, {
    metadata: {
      contentType: mimeType,
    },
    public: true, // Make it public so we can easily link the URL
  });

  // Return the public URL
  return file.publicUrl();
}
