<script setup lang="ts">
import { ref, onMounted, onUnmounted, watch, nextTick } from 'vue';
import { MotionDetector, type BoundingBox } from '../agents/MotionDetector';
import { ObjectRecognizer, type DetectedObject } from '../agents/ObjectRecognizer';

const emit = defineEmits<{
  (e: 'motion-detected', name: string): void
}>();

const videoRef = ref<HTMLVideoElement | null>(null);
const canvasRef = ref<HTMLCanvasElement | null>(null);
const overlayRef = ref<HTMLCanvasElement | null>(null);
const isStreaming = ref(false);
const motionDetected = ref(false);
const error = ref<string | null>(null);
const isLoadingModel = ref(true);

// Agents
const motionAgent = new MotionDetector(30, 0.001);
const objectAgent = new ObjectRecognizer();

// State
let animationFrameId: number;
let previousFrame: ImageData | null = null;
let cooldownTimer: number | null = null;
let lastObjectCheck = 0;
const OBJECT_CHECK_INTERVAL = 200; // ms

// Debug State
let frameCount = 0;
let lastFpsTime = performance.now();

// Tracking
interface TrackedObject {
    id: number;
    bbox: [number, number, number, number];
    class: string;
    customName?: string;
    lastSeen: number;
    score: number;
    lastIdentificationAttempt?: number; // timestamp
}

let nextObjectId = 1;
const trackedObjects = ref<TrackedObject[]>([]);
const MAX_TRACK_DISTANCE = 100; // pixels (in video source coordinates)
const TRACK_TTL = 1000; // ms to keep a track alive without detection

// Debug State (Consolidated)
const debugInfo = ref({
  readyState: 0,
  videoSize: '0x0',
  canvasSize: '0x0',
  detections: 0,
  fps: 0,
  tracked: 0,
  memoryStatus: 'Active'
});

// Tracking current detections for interaction
const currentDetections = ref<(DetectedObject & { isUnknown?: boolean, originalClass?: string, trackId?: number })[]>([]);

// UI State for renaming
const showRenameModal = ref(false);
const selectedObject = ref<{ label: string, isUnknown: boolean, originalClass: string, trackId?: number } | null>(null);
const newNameInput = ref("");

const startCamera = async () => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true });
    if (videoRef.value) {
      videoRef.value.srcObject = stream;
      // Explicitly play to ensure readyState advances
      await videoRef.value.play();
      isStreaming.value = true;
      error.value = null;
      
      // Restart the processing loop
      processFrame(0);
    }
  } catch (err) {
    console.error("Error accessing webcam:", err);
    error.value = "Could not access webcam. Please ensure permissions are granted.";
  }
};

const stopCamera = () => {
  if (videoRef.value && videoRef.value.srcObject) {
    const stream = videoRef.value.srcObject as MediaStream;
    stream.getTracks().forEach(track => track.stop());
    videoRef.value.srcObject = null;
    isStreaming.value = false;
  }
  cancelAnimationFrame(animationFrameId);
  
  // Clear detections and overlay
  currentDetections.value = [];
  motionDetected.value = false;
  previousFrame = null;
  
  if (overlayRef.value) {
      const ctx = overlayRef.value.getContext('2d');
      if (ctx) {
          ctx.clearRect(0, 0, overlayRef.value.width, overlayRef.value.height);
      }
  }
};

// Helper: Calculate center of bbox
const getCenter = (bbox: [number, number, number, number]) => {
    return {
        x: bbox[0] + bbox[2] / 2,
        y: bbox[1] + bbox[3] / 2
    };
};

// Helper: Euclidean distance
const getDistance = (p1: {x: number, y: number}, p2: {x: number, y: number}) => {
    return Math.sqrt(Math.pow(p1.x - p2.x, 2) + Math.pow(p1.y - p2.y, 2));
};

const processFrame = async (timestamp: number) => {
  if (!videoRef.value || !canvasRef.value || !overlayRef.value || !isStreaming.value) {
     animationFrameId = requestAnimationFrame(processFrame);
     return;
  }

  const video = videoRef.value;
  const canvas = canvasRef.value;
  const overlay = overlayRef.value;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const overlayCtx = overlay.getContext('2d');

  // Update Debug Info
  frameCount++;
  if (timestamp - lastFpsTime >= 1000) {
      debugInfo.value.fps = frameCount;
      frameCount = 0;
      lastFpsTime = timestamp;
      // Update memory status periodically
      debugInfo.value.memoryStatus = objectAgent.getMemoryStats();
  }
  debugInfo.value.readyState = video.readyState;
  debugInfo.value.videoSize = `${video.videoWidth}x${video.videoHeight}`;

  if (!ctx || !overlayCtx || video.readyState < 2) { // 2 = HAVE_CURRENT_DATA
    animationFrameId = requestAnimationFrame(processFrame);
    return;
  }
  
  if (video.videoWidth === 0 || video.videoHeight === 0) {
    animationFrameId = requestAnimationFrame(processFrame);
    return;
  }

  // Draw current video frame to canvas (small resolution for processing)
  canvas.width = 320;
  canvas.height = 240;
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

  // Match overlay size to video display size
  if (overlay.width !== video.clientWidth || overlay.height !== video.clientHeight) {
      overlay.width = video.clientWidth;
      overlay.height = video.clientHeight;
      debugInfo.value.canvasSize = `${overlay.width}x${overlay.height}`;
  }
  
  overlayCtx.clearRect(0, 0, overlay.width, overlay.height);

  const scaleX = overlay.width / canvas.width;
  const scaleY = overlay.height / canvas.height;
  const videoScaleX = overlay.width / video.videoWidth;
  const videoScaleY = overlay.height / video.videoHeight;

  // 1. Run Object Detection (Interval)
  if (timestamp - lastObjectCheck > OBJECT_CHECK_INTERVAL) {
    objectAgent.detect(video).then(rawDetections => {
        // Tracker Logic: Match raw detections to existing trackedObjects
        const newTracks: TrackedObject[] = [];
        const usedTrackIds = new Set<number>();

        rawDetections.forEach(det => {
            const detCenter = getCenter(det.bbox);
            let bestMatchId = -1;
            let minDst = MAX_TRACK_DISTANCE;

            // Find closest existing track
            trackedObjects.value.forEach(track => {
                if (track.class !== det.class) return; // Only match same class
                if (usedTrackIds.has(track.id)) return; // Already matched this frame

                const trackCenter = getCenter(track.bbox);
                const dst = getDistance(detCenter, trackCenter);

                if (dst < minDst) {
                    minDst = dst;
                    bestMatchId = track.id;
                }
            });

            if (bestMatchId !== -1) {
                // Update existing track with SMOOTHING (Lerp)
                const existingTrack = trackedObjects.value.find(t => t.id === bestMatchId)!;
                
                const alpha = 0.2; // Smoothing factor (lower = smoother but more lag)
                
                existingTrack.bbox = [
                    existingTrack.bbox[0] + (det.bbox[0] - existingTrack.bbox[0]) * alpha,
                    existingTrack.bbox[1] + (det.bbox[1] - existingTrack.bbox[1]) * alpha,
                    existingTrack.bbox[2] + (det.bbox[2] - existingTrack.bbox[2]) * alpha,
                    existingTrack.bbox[3] + (det.bbox[3] - existingTrack.bbox[3]) * alpha
                ];
                
                existingTrack.lastSeen = timestamp;
                existingTrack.score = det.score;
                usedTrackIds.add(bestMatchId);
                newTracks.push(existingTrack);
            } else {
                // Create new track
                newTracks.push({
                    id: nextObjectId++,
                    bbox: det.bbox,
                    class: det.class,
                    lastSeen: timestamp,
                    score: det.score
                });
            }
        });

        // Keep tracks that weren't matched but are within TTL (ghosts)
        trackedObjects.value.forEach(track => {
            if (!usedTrackIds.has(track.id) && (timestamp - track.lastSeen) < TRACK_TTL) {
                newTracks.push(track);
            }
        });

        trackedObjects.value = newTracks;
        debugInfo.value.tracked = newTracks.length;
    });
    lastObjectCheck = timestamp;
  }

  // 1.5 Identification Loop (Periodic for Tracks)
  // Check tracked objects that need identification
  trackedObjects.value.forEach(track => {
      // Logic: If unnamed, scan FAST (200ms). If named, scan SLOW (2000ms) to re-verify.
      const scanInterval = track.customName ? 2000 : 200;
      
      if (track.class !== "Unknown") {
          if (!track.lastIdentificationAttempt || timestamp - track.lastIdentificationAttempt > scanInterval) {
              track.lastIdentificationAttempt = timestamp;
              
              // Run extraction (async-ish but handled in strict loop)
              const embedding = objectAgent.extractEmbedding(video, track.bbox);
              if (embedding) {
                  const match = objectAgent.findMatch(embedding, track.class);
                  embedding.dispose(); // Cleanup!
                  
                  if (match) {
                      // Only log if it changes (or is new)
                      if (track.customName !== match) {
                          console.log(`Identified Object ${track.id} (${track.class}) as ${match}`);
                          track.customName = match;
                      }
                  } else {
                      // No match found (remains "person")
                  }
              }
          }
      }
  });

  // 2. Run Motion Detection (Every Frame)
  const currentFrame = ctx.getImageData(0, 0, canvas.width, canvas.height);
  let motionBox: BoundingBox | null = null;
  
  if (previousFrame) {
      motionBox = motionAgent.detect(currentFrame, previousFrame);
      // if (motionBox) console.log("Motion detected!", motionBox);
  } else {
      // console.log("Initializing first frame for motion detection...");
  }
  previousFrame = currentFrame;

  // 3. Merge and Draw
  const currentDisplayList: (DetectedObject & { isUnknown?: boolean, originalClass?: string, trackId?: number })[] = [];

  // Add Known Objects (from Tracker)
  trackedObjects.value.forEach(track => {
      currentDisplayList.push({
          bbox: [
              track.bbox[0] * videoScaleX,
              track.bbox[1] * videoScaleY,
              track.bbox[2] * videoScaleX,
              track.bbox[3] * videoScaleY
          ],
          class: track.customName || track.class, // Use custom name if set
          score: track.score,
          isUnknown: false,
          originalClass: track.class,
          trackId: track.id // Store ID for renaming
      });
  });

  // Handle Motion / Unknown
  if (motionBox) {
      motionDetected.value = true;
      
      // Check overlap with TRACKED objects (in Video Source Space)
      const mX = motionBox.x * (video.videoWidth / canvas.width);
      const mY = motionBox.y * (video.videoHeight / canvas.height);
      const mW = motionBox.width * (video.videoWidth / canvas.width);
      const mH = motionBox.height * (video.videoHeight / canvas.height);

      let detectedName = "Unknown Object";

      const matchedTrack = trackedObjects.value.find(track => {
          const [ox, oy, ow, oh] = track.bbox;
          return (
              ox < mX + mW &&
              ox + ow > mX &&
              oy < mY + mH &&
              oy + oh > mY
          );
      });

      if (matchedTrack) {
          detectedName = matchedTrack.customName || matchedTrack.class;
      } else {
          currentDisplayList.push({
              bbox: [
                  motionBox.x * scaleX,
                  motionBox.y * scaleY,
                  motionBox.width * scaleX,
                  motionBox.height * scaleY
              ],
              class: "Unknown",
              score: 1.0,
              isUnknown: true,
              originalClass: "unknown_motion"
          });
      }

      emit('motion-detected', detectedName);
      
      if (cooldownTimer) clearTimeout(cooldownTimer);
      cooldownTimer = window.setTimeout(() => {
        motionDetected.value = false;
      }, 500);
  }

  currentDetections.value = currentDisplayList;
  debugInfo.value.detections = currentDetections.value.length;
  // ... Drawing Logic ...


  // Draw Detections
  currentDetections.value.forEach(obj => {
    const [x, y, w, h] = obj.bbox;
    
    // Style
    overlayCtx.strokeStyle = obj.isUnknown ? '#f59e0b' : '#3b82f6'; 
    overlayCtx.lineWidth = 3;
    overlayCtx.strokeRect(x, y, w, h);

    // Label
    overlayCtx.fillStyle = obj.isUnknown ? '#f59e0b' : '#3b82f6';
    const text = `${obj.class} ${obj.isUnknown ? '' : Math.round(obj.score * 100) + '%'}`;
    overlayCtx.font = "14px monospace";
    const textMetrics = overlayCtx.measureText(text);
    overlayCtx.fillRect(x, y - 22, textMetrics.width + 10, 22);
    
    overlayCtx.fillStyle = '#ffffff';
    overlayCtx.fillText(text, x + 5, y - 6);
  });

  animationFrameId = requestAnimationFrame(processFrame);
};

const handleCanvasClick = (event: MouseEvent) => {
    if (!overlayRef.value) return;
    const rect = overlayRef.value.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;

    // Find clicked object (iterate backwards to get top-most)
    for (let i = currentDetections.value.length - 1; i >= 0; i--) {
        const obj = currentDetections.value[i];
        if (!obj) continue;
        const [bx, by, bw, bh] = obj.bbox;

        if (x >= bx && x <= bx + bw && y >= by && y <= by + bh) {
            openRenameModal(obj);
            break;
        }
    }
};

const openRenameModal = (obj: any) => {
    selectedObject.value = obj;
    newNameInput.value = obj.class;
    showRenameModal.value = true;
};

const saveName = () => {
    if (selectedObject.value && newNameInput.value) {
        // Find the tracked object and update its custom name
        const trackId = (selectedObject.value as any).trackId;
        
        if (trackId !== undefined && videoRef.value) {
             const track = trackedObjects.value.find(t => t.id === trackId);
             if (track) {
                 track.customName = newNameInput.value;
                 
                 // LEARN: Extract features and save to memory
                 // We need to capture the current look
                 const embedding = objectAgent.extractEmbedding(videoRef.value, track.bbox);
                 if (embedding) {
                     objectAgent.learn(newNameInput.value, track.class, embedding);
                     // Embedding is kept inside learn(), so don't dispose here (learn clones it)
                     // Actually my implementation of learn() uses .clone(), so we SHOULD dispose this one.
                     embedding.dispose();
                 }
             }
        }
    }
    showRenameModal.value = false;
    selectedObject.value = null;
};

onMounted(async () => {
  await objectAgent.load();
  isLoadingModel.value = false;
  
  await nextTick();
  // startCamera removed - User must start manually
});

onUnmounted(() => {
  stopCamera();
  if (cooldownTimer) clearTimeout(cooldownTimer);
});

watch(isStreaming, (newVal) => {
  if (newVal) {
    // restart loop if needed
  }
});
</script>

<template>
  <div class="relative w-full rounded-lg overflow-hidden shadow-xl bg-black">
    <!-- Video Area (Aspect Ratio Locked) -->
    <div class="relative w-full aspect-video bg-black flex items-center justify-center">
        <div v-if="error" class="p-4 text-red-500 bg-gray-900 absolute z-20">
          {{ error }}
        </div>

        <!-- Loading Overlay -->
        <div v-if="isLoadingModel" class="absolute inset-0 z-50 flex flex-col items-center justify-center bg-gray-900/90 backdrop-blur">
            <div class="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500"></div>
            <p class="mt-4 text-blue-400 font-mono text-sm animate-pulse">Initializing Neural Net...</p>
        </div>
        
        <div v-else class="relative group w-full h-full">
          <video 
            ref="videoRef" 
            autoplay 
            playsinline 
            class="block w-full h-full object-contain transition-all duration-200"
            :class="{ 'opacity-50': !isStreaming }"
          ></video>
          
          <!-- Overlay Canvas for Bounding Boxes -->
          <canvas 
            ref="overlayRef" 
            class="absolute inset-0 w-full h-full cursor-crosshair"
            @click="handleCanvasClick"
          ></canvas>

          <!-- Hidden canvas for processing -->
          <canvas ref="canvasRef" class="hidden"></canvas>
          
          <!-- Status Badge -->
          <div class="absolute top-4 left-4 flex items-center gap-2 bg-black/60 px-3 py-1 rounded-full backdrop-blur-sm pointer-events-none">
            <div 
              class="w-3 h-3 rounded-full transition-colors duration-300"
              :class="!isStreaming ? 'bg-gray-500' : (motionDetected ? 'bg-red-500 animate-pulse' : 'bg-green-500')"
            ></div>
            <span class="text-white text-xs font-mono font-bold">
              {{ !isStreaming ? 'OFFLINE' : (motionDetected ? 'ACTIVITY DETECTED' : 'MONITORING') }}
            </span>
          </div>

          <!-- Tooltip Hint -->
          <div class="absolute bottom-4 left-1/2 -translate-x-1/2 bg-black/50 text-white text-[10px] px-2 py-1 rounded opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
            Click any box to rename object
          </div>
        </div>
    </div>

    <!-- Debug Info (Bottom Part) -->
    <div class="px-4 py-2 bg-gray-900 border-t border-gray-800 text-[10px] text-gray-500 font-mono flex flex-col gap-1">
        <div class="flex gap-4">
            <span>ReadyState: {{ debugInfo.readyState }}</span>
            <span>Vid: {{ debugInfo.videoSize }}</span>
            <span>Canvas: {{ debugInfo.canvasSize }}</span>
            <span>FPS: {{ debugInfo.fps }}</span>
            <span>Objs: {{ debugInfo.detections }}</span>
        </div>
        <div class="text-blue-400">
            Memory: {{ debugInfo.memoryStatus }}
        </div>
    </div>

    <!-- Controls (Footer) -->
    <div class="p-4 bg-gray-800 flex justify-between items-center">
      <button 
        @click="isStreaming ? stopCamera() : startCamera()"
        class="px-4 py-2 rounded font-bold text-sm transition-colors"
        :class="isStreaming ? 'bg-red-600 hover:bg-red-700 text-white' : 'bg-green-600 hover:bg-green-700 text-white'"
      >
        {{ isStreaming ? 'Stop Camera' : 'Start Camera' }}
      </button>
      
      <span class="text-gray-400 text-xs font-mono">
        Agents: PixelDiff + COCO-SSD
      </span>
    </div>

    <!-- Rename Modal -->
    <div v-if="showRenameModal" class="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
        <div class="bg-gray-800 border border-gray-700 p-6 rounded-xl shadow-2xl w-full max-w-sm">
            <h3 class="text-lg font-bold text-white mb-4">Identify Object</h3>
            <p class="text-gray-400 text-sm mb-4">
                What should we call this 
                <span class="text-blue-400 font-mono">{{ selectedObject?.originalClass }}</span>?
            </p>
            <input 
                v-model="newNameInput"
                type="text" 
                class="w-full bg-gray-900 border border-gray-700 rounded p-2 text-white focus:border-blue-500 focus:outline-none mb-4"
                placeholder="Enter new name..."
                @keyup.enter="saveName"
                autoFocus
            />
            <div class="flex justify-end gap-2">
                <button @click="showRenameModal = false" class="px-4 py-2 text-gray-400 hover:text-white text-sm">Cancel</button>
                <button @click="saveName" class="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded text-sm font-bold">Save Label</button>
            </div>
        </div>
    </div>
  </div>
</template>