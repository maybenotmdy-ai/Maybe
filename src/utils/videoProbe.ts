import type { VideoMetadata } from '../types.ts';

export async function extractLocalVideoMetadata(file: File): Promise<VideoMetadata> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.src = objectUrl;

    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error('Could not read video metadata. Ensure the file is a valid MP4, MOV, or WebM video.'));
    });

    const durationSec = Number.isFinite(video.duration) && video.duration > 0 ? Number(video.duration.toFixed(2)) : 0;
    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;

    // Seek to 15% of video to grab a representative thumbnail
    const captureTime = Math.min(Math.max(0.4, durationSec * 0.15), Math.max(0.1, durationSec - 0.1));
    video.currentTime = captureTime;

    await new Promise<void>((resolve) => {
      const onSeeked = () => {
        video.removeEventListener('seeked', onSeeked);
        resolve();
      };
      video.addEventListener('seeked', onSeeked);
      setTimeout(resolve, 1500);
    });

    let thumbnailDataUrl = '';
    try {
      const canvas = document.createElement('canvas');
      const maxW = 480;
      const scale = Math.min(1, maxW / width);
      canvas.width = Math.max(160, Math.round(width * scale));
      canvas.height = Math.max(90, Math.round(height * scale));
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        thumbnailDataUrl = canvas.toDataURL('image/jpeg', 0.82);
      }
    } catch {
      thumbnailDataUrl = '';
    }

    return {
      fileName: file.name,
      fileSize: file.size,
      durationSec,
      width,
      height,
      mimeType: file.type || 'video/mp4',
      thumbnailDataUrl,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function measureBrowserAudioDuration(blob: Blob): Promise<number> {
  try {
    const arrayBuf = await blob.arrayBuffer();
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    try {
      const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
      return Number(decoded.duration.toFixed(3));
    } finally {
      await ctx.close();
    }
  } catch {
    return 0;
  }
}
