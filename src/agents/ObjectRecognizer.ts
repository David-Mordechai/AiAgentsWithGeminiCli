import '@tensorflow/tfjs';
import * as cocoSsd from '@tensorflow-models/coco-ssd';
import * as mobilenet from '@tensorflow-models/mobilenet';
import * as tf from '@tensorflow/tfjs';

export interface DetectedObject {
  bbox: [number, number, number, number]; // [x, y, width, height]
  class: string;
  score: number;
  id?: string; 
}

interface MemoryEntry {
  label: string;
  class: string; // "person", "cup"
  embeddings: tf.Tensor1D[]; // List of visual fingerprints
  timestamp: number;
}

interface SerializedMemoryEntry {
    label: string;
    class: string;
    embeddings: number[][]; // Serialized tensors
    timestamp: number;
}

const DB_NAME = 'SentinelCoreDB';
const STORE_NAME = 'visual_memory';

export class ObjectRecognizer {
  private detectionModel: cocoSsd.ObjectDetection | null = null;
  private featureModel: mobilenet.MobileNet | null = null;
  
  // The Brain: Stores what objects look like
  private memory: MemoryEntry[] = [];
  private SIMILARITY_THRESHOLD = 0.70; // Lowered to 0.70 to improve recall for returning persons

  async load() {
    console.log("Loading COCO-SSD...");
    this.detectionModel = await cocoSsd.load();
    console.log("Loading MobileNet...");
    this.featureModel = await mobilenet.load({ version: 2, alpha: 1.0 });
    
    // Load persistent memory
    await this.loadFromStorage();
    
    console.log("AI Models & Memory Loaded");
  }

  getMemoryStats(): string {
      if (this.memory.length === 0) return "Memory Empty";
      return this.memory.map(m => `${m.label}(${m.embeddings.length})`).join(', ');
  }

  async detect(image: HTMLVideoElement | HTMLCanvasElement): Promise<DetectedObject[]> {
    if (!this.detectionModel) return [];
    
    // Detect objects
    const predictions = await this.detectionModel.detect(image);
    
    return predictions.map(pred => {
      let bbox = pred.bbox;

      // Heuristic: If it's a person, focus on the "face" area (Top center)
      if (pred.class === 'person') {
          const [x, y, w, h] = bbox;
          const faceW = w * 0.5; // Estimate face is half the body width
          
          // Calculate height based on width (faces are roughly 1:1.25 ratio)
          // This works better for webcam close-ups (head & shoulders) vs full body
          let faceH = faceW * 1.25; 
          
          // Clamp height to not exceed the detected box
          if (faceH > h) faceH = h;

          const faceX = x + (w - faceW) / 2; // Center horizontally
          const faceY = y; // Top aligned
          bbox = [faceX, faceY, faceW, faceH];
      }

      return {
        bbox: bbox,
        class: pred.class,
        score: pred.score
      };
    });
  }

  /**
   * Extracts a visual fingerprint (embedding) from a specific region of the image.
   */
  extractEmbedding(image: HTMLVideoElement | HTMLCanvasElement, bbox: [number, number, number, number]): tf.Tensor1D | null {
    if (!this.featureModel) return null;

    const [x, y, w, h] = bbox.map(Math.round) as [number, number, number, number];
    let imgWidth, imgHeight;

    if (image instanceof HTMLVideoElement) {
        imgWidth = image.videoWidth;
        imgHeight = image.videoHeight;
    } else {
        imgWidth = image.width;
        imgHeight = image.height;
    }

    // Validation
    if (w <= 0 || h <= 0 || x < 0 || y < 0 || x + w > imgWidth || y + h > imgHeight) {
        return null;
    }

    return tf.tidy(() => {
        const imgTensor = tf.browser.fromPixels(image);
        const crop = imgTensor.slice([y, x, 0], [h, w, 3]);
        const embedding = this.featureModel!.infer(crop, true);
        return embedding.flatten() as tf.Tensor1D;
    });
  }

  /**
   * Compares an embedding against the memory to find a known identity.
   */
  findMatch(embedding: tf.Tensor1D, objClass: string): string | null {
    let bestLabel: string | null = null;
    let bestScore = -1;

    // Iterate through memory
    for (const entry of this.memory) {
        if (entry.class !== objClass) continue; // Only compare "person" to "person"

        for (const storedEmb of entry.embeddings) {
            // Cosine Similarity
            const similarity = tf.tidy(() => {
                const dot = embedding.dot(storedEmb);
                const normA = embedding.norm();
                const normB = storedEmb.norm();
                return dot.div(normA.mul(normB)).dataSync()[0];
            });

            // Debug log
            // console.log(`Comparing against ${entry.label}: Score ${similarity.toFixed(2)}`);

            if (similarity !== undefined && similarity > bestScore) {
                bestScore = similarity;
                if (similarity > this.SIMILARITY_THRESHOLD) {
                    bestLabel = entry.label;
                }
            }
        }
    }

    if (bestScore > 0.6) {
        if (bestLabel) {
            console.log(`✅ MATCH: ${objClass} identified as ${bestLabel} (Score: ${bestScore.toFixed(2)} > ${this.SIMILARITY_THRESHOLD})`);
        } else {
            console.log(`❌ REJECT: ${objClass} looks like ${this.memory.find(m => m.class === objClass)?.label || 'someone'} but score too low (${bestScore.toFixed(2)} < ${this.SIMILARITY_THRESHOLD})`);
        }
    }
    return bestLabel;
  }

  /**
   * Teaches the AI that this visual look belongs to "Label".
   */
  async learn(label: string, objClass: string, embedding: tf.Tensor1D) {
    // Check if we already have this label
    let entry = this.memory.find(m => m.label === label && m.class === objClass);
    
    if (!entry) {
        entry = {
            label,
            class: objClass,
            embeddings: [],
            timestamp: Date.now()
        };
        this.memory.push(entry);
    }

    // Keep memory lean: Max 5 embeddings per identity (FIFO)
    if (entry.embeddings.length >= 5) {
        const old = entry.embeddings.shift();
        old?.dispose();
    }
    
    const keep = tf.keep(embedding.clone());
    entry.embeddings.push(keep);
    
    console.log(`Learned: ${label} (Total Samples: ${entry.embeddings.length})`);
    
    // Persist changes
    await this.saveToStorage();
  }

  // Persistence Logic
  private async openDB(): Promise<IDBDatabase> {
      return new Promise((resolve, reject) => {
          const request = indexedDB.open(DB_NAME, 1);
          request.onupgradeneeded = (event) => {
              const db = (event.target as IDBOpenDBRequest).result;
              if (!db.objectStoreNames.contains(STORE_NAME)) {
                  db.createObjectStore(STORE_NAME, { keyPath: 'label' });
              }
          };
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
      });
  }

  private async saveToStorage() {
      try {
          const db = await this.openDB();
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);

          // Serialize all memory
          for (const entry of this.memory) {
              const serialized: SerializedMemoryEntry = {
                  label: entry.label,
                  class: entry.class,
                  timestamp: entry.timestamp,
                  embeddings: entry.embeddings.map(t => Array.from(t.dataSync()))
              };
              store.put(serialized);
          }
          
          console.log("Memory saved to disk.");
      } catch (err) {
          console.error("Failed to save memory:", err);
      }
  }

  private async loadFromStorage() {
      try {
          const db = await this.openDB();
          return new Promise<void>((resolve) => {
              const tx = db.transaction(STORE_NAME, 'readonly');
              const store = tx.objectStore(STORE_NAME);
              const request = store.getAll();
              
              request.onsuccess = () => {
                  const serializedData = request.result as SerializedMemoryEntry[];
                  
                  this.memory = serializedData.map(item => ({
                      label: item.label,
                      class: item.class,
                      timestamp: item.timestamp,
                      embeddings: item.embeddings.map(arr => tf.keep(tf.tensor1d(arr)))
                  }));
                  
                  console.log(`Restored ${this.memory.length} identities from persistent storage.`);
                  resolve();
              };
              request.onerror = () => {
                  console.error("Error reading from DB");
                  resolve(); 
              };
          });
      } catch (err) {
          console.error("Failed to load memory:", err);
      }
  }
}