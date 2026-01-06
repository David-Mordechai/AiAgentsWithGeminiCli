<script setup lang="ts">
import WebcamFeed from './components/WebcamFeed.vue';
import { ref, onMounted, onUnmounted } from 'vue';

const logs = ref<{time: string, msg: string}[]>([]);
const videoColRef = ref<HTMLDivElement | null>(null);
const sidebarHeight = ref(0);

let resizeObserver: ResizeObserver | null = null;

const handleMotion = (name: string) => {
  const now = new Date();
  const timeString = now.toLocaleTimeString();
  // Debounce adding logs slightly to avoid spam
  if (logs.value.length > 0 && logs.value[0]?.time === timeString && logs.value[0]?.msg.includes(name)) return;
  
  logs.value.unshift({
    time: timeString,
    msg: `Motion: ${name} detected`
  });

  if (logs.value.length > 20) logs.value.pop();
};

onMounted(() => {
  if (videoColRef.value) {
    resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
         sidebarHeight.value = entry.contentRect.height;
      }
    });
    resizeObserver.observe(videoColRef.value);
  }
});

onUnmounted(() => {
  if (resizeObserver) {
    resizeObserver.disconnect();
  }
});
</script>

<template>
  <div class="min-h-screen bg-gray-900 text-gray-100 font-sans selection:bg-red-500 selection:text-white">
    <header class="bg-black/50 backdrop-blur border-b border-gray-800 sticky top-0 z-50">
      <div class="container mx-auto px-4 py-4 flex items-center justify-between">
        <div class="flex items-center gap-3">
          <div class="w-8 h-8 bg-gradient-to-tr from-blue-500 to-purple-500 rounded-lg flex items-center justify-center">
            <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
            </svg>
          </div>
          <h1 class="text-xl font-bold tracking-tight">Sentinel <span class="text-blue-500">Core</span></h1>
        </div>
        <div class="text-xs font-mono text-gray-500">
          SYSTEM STATUS: <span class="text-green-500">ONLINE</span>
        </div>
      </div>
    </header>

    <main class="container mx-auto px-4 py-8">
      <div class="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start">
        
        <!-- Main Feed Column -->
        <div class="lg:col-span-2" ref="videoColRef">
          <div class="bg-gray-800/50 rounded-xl p-1 border border-gray-700/50 w-full overflow-hidden sticky top-24">
            <WebcamFeed @motion-detected="handleMotion" />
          </div>
        </div>

        <!-- Sidebar / Info -->
        <div 
            class="lg:col-span-1 flex flex-col gap-6"
            :style="{ height: sidebarHeight > 0 ? sidebarHeight + 'px' : 'auto' }"
        >
          
          <!-- Event Log -->
          <div class="bg-gray-800 rounded-xl border border-gray-700 overflow-hidden flex flex-col flex-[0.7] min-h-0">
            <div class="p-4 border-b border-gray-700 bg-gray-800/80">
              <h2 class="font-bold flex items-center gap-2">
                <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4 text-yellow-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                Event Log
              </h2>
            </div>
            <div class="flex-1 overflow-y-auto p-2 space-y-1 font-mono text-xs custom-scrollbar">
              <div 
                v-for="(log, idx) in logs" 
                :key="idx" 
                class="p-2 rounded bg-gray-700/30 border-l-2 border-red-500 animate-fade-in"
              >
                <span class="text-gray-500">[{{ log.time }}]</span>
                <span class="text-red-300 ml-2">{{ log.msg }}</span>
              </div>
              <div v-if="logs.length === 0" class="text-center text-gray-600 py-8 italic">
                No events detected yet...
              </div>
            </div>
          </div>

          <!-- Config & Environment Grid (Nested) -->
          <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-1 gap-4">
            
            <!-- Agent Config -->
            <div class="bg-gray-800/30 p-4 rounded-lg border border-gray-700/30">
              <h3 class="text-sm font-semibold text-gray-400 mb-2 uppercase tracking-wider flex items-center gap-2">
                <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                   <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                   <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
                System Config
              </h3>
              <div class="space-y-2 text-xs">
                <div class="flex justify-between border-b border-gray-700/50 pb-1">
                  <span class="text-gray-500">Vision Model</span>
                  <span class="font-mono text-blue-300">COCO-SSD v2</span>
                </div>
                <div class="flex justify-between border-b border-gray-700/50 pb-1">
                  <span class="text-gray-500">Feature Extractor</span>
                  <span class="font-mono text-purple-300">MobileNet</span>
                </div>
                <div class="flex justify-between pb-1">
                  <span class="text-gray-500">Memory Engine</span>
                  <span class="font-mono text-green-300">IndexedDB</span>
                </div>
              </div>
            </div>

            <!-- Environment -->
             <div class="bg-gray-800/30 p-4 rounded-lg border border-gray-700/30">
              <h3 class="text-sm font-semibold text-gray-400 mb-2 uppercase tracking-wider flex items-center gap-2">
                <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 3v2m6-2v2M9 19v2m6-2v2M5 9H3m2 6H3m18-6h-2m2 6h-2M7 19h10a2 2 0 002-2V7a2 2 0 00-2-2H7a2 2 0 00-2 2v10a2 2 0 002 2zM9 9h6v6H9V9z" />
                </svg>
                Environment
              </h3>
              <div class="space-y-2 text-xs">
                <div class="flex justify-between border-b border-gray-700/50 pb-1">
                  <span class="text-gray-500">Input Source</span>
                  <span class="font-mono text-white">Webcam (0)</span>
                </div>
                <div class="flex justify-between border-b border-gray-700/50 pb-1">
                  <span class="text-gray-500">Resolution</span>
                  <span class="font-mono text-white">Native</span>
                </div>
                <div class="flex justify-between pb-1">
                  <span class="text-gray-500">Processing</span>
                  <span class="font-mono text-yellow-300">Client-Side (GPU)</span>
                </div>
              </div>
            </div>

          </div>
        </div>

      </div>
    </main>
  </div>
</template>

<style scoped>
.custom-scrollbar::-webkit-scrollbar {
  width: 6px;
}
.custom-scrollbar::-webkit-scrollbar-track {
  background: #1f2937; 
}
.custom-scrollbar::-webkit-scrollbar-thumb {
  background: #4b5563; 
  border-radius: 3px;
}
.custom-scrollbar::-webkit-scrollbar-thumb:hover {
  background: #6b7280; 
}

@keyframes fadeIn {
  from { opacity: 0; transform: translateY(-5px); }
  to { opacity: 1; transform: translateY(0); }
}
.animate-fade-in {
  animation: fadeIn 0.2s ease-out;
}
</style>