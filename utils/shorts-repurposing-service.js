const fs = require('fs').promises;
const path = require('path');
const { runFFmpeg } = require('./ffmpeg');
const { Logger } = require('./logger');
const { normalizeTags } = require('./youtube-metadata-validator');

const LAYOUTS = new Set(['blur', 'crop', 'stacked']);

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, Number(value) || minimum));
}

function validTime(value) {
  if (typeof value !== 'string') throw new Error('Short publish time is invalid');
  const raw = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/.exec(raw);
  if (!match) throw new Error('Short publish time is invalid');
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day) {
    throw new Error('Short publish time is invalid');
  }
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) throw new Error('Short publish time is invalid');
  return date;
}

function sentence(value = '') {
  return String(value).trim().split(/(?<=[.!?])\s+/)[0]?.trim() || '';
}

function truncate(value, maximum) {
  const normalized = String(value || '').replace(/\s+/g, ' ').trim();
  const chars = Array.from(normalized);
  if (chars.length <= maximum) return normalized;
  return `${chars.slice(0, Math.max(0, maximum - 1)).join('').trim()}…`;
}

function srtTime(milliseconds) {
  const hours = Math.floor(milliseconds / 3600000);
  const minutes = Math.floor((milliseconds % 3600000) / 60000);
  const secs = Math.floor((milliseconds % 60000) / 1000);
  const millis = milliseconds % 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(millis).padStart(3, '0')}`;
}

class ShortsRepurposingService {
  constructor(db, publishing, options = {}) {
    this.db = db;
    this.publishing = publishing;
    this.logger = options.logger || new Logger('ShortsRepurposing');
    this.dataRoot = options.dataRoot || path.join(__dirname, '..', 'data', 'shorts');
    this.width = Number(options.width || 1080);
    this.height = Number(options.height || 1920);
    this.runFFmpeg = options.runFFmpeg || runFFmpeg;
    this.rendering = new Set();
  }

  async propose(productionId, input = {}) {
    const bundle = await this.requireSource(productionId);
    const existing = await this.db.listShortClips(productionId);
    if (existing.length && input.replace !== true) return existing;
    if (existing.some(clip => ['approved', 'scheduled', 'uploading', 'published', 'reconciliation_required'].includes(clip.status))) {
      const error = new Error('Approved, scheduled, or published Shorts cannot be replaced');
      error.status = 409;
      throw error;
    }

    const count = Math.round(clamp(input.count || 3, 1, 5));
    const sourceScenes = bundle.scenes || [];
    const scenes = sourceScenes.filter(scene =>
      scene.assetPath && scene.status === 'ready' &&
      ['current', 'intentional_silence'].includes(scene.narrationStatus)
    );
    if (!scenes.length || scenes.length !== sourceScenes.length) {
      const error = new Error('Every source scene must be rebuilt and current before creating Short drafts');
      error.status = 409;
      throw error;
    }

    const sourceTitle = bundle.editorData?.title || bundle.seo?.title || bundle.script?.title || bundle.strategy?.topic || 'Untitled video';
    const windows = this.selectWindows(scenes, count);
    const baseTime = this.nextPublishBase(bundle);
    const inheritedEvidence = this.inheritedEvidence(bundle);
    const clips = windows.map((window, position) => {
      const lead = window.scenes.find(scene => scene.narrationStatus !== 'intentional_silence' && scene.scriptText?.trim());
      const hook = sentence(lead?.scriptText) || sourceTitle;
      const title = truncate(hook, 96);
      return {
        productionId,
        position,
        title,
        description: truncate(`A quick takeaway from ${sourceTitle}. Watch the full video on this channel. #Shorts`, 5000),
        tags: (() => {
          const base = normalizeTags(bundle.seo?.tags).filter(t => t.toLowerCase() !== 'shorts');
          return [...base.slice(0, 14), 'Shorts'];
        })(),
        sourceSceneIds: window.scenes.map(scene => scene.id),
        startSeconds: window.startSeconds,
        duration: window.duration,
        layout: position === 1 ? 'crop' : position === 2 ? 'stacked' : 'blur',
        rationale: `Selected from ${window.scenes.map(scene => scene.label).join(', ')} as a self-contained vertical excerpt.`,
        status: 'proposed',
        publishTime: new Date(baseTime.getTime() + position * 86400000).toISOString(),
        privacyStatus: 'private',
        inheritedEvidence
      };
    });
    return this.db.replaceShortClips(productionId, clips);
  }

  selectWindows(scenes, requestedCount) {
    const timeline = [];
    let cursor = 0;
    for (const scene of scenes) {
      // Advance the source timeline by the scene's real duration; the 180s
      // excerpt limit applies to the selected clip, not to the source cursor.
      const duration = clamp(scene.duration || 5, 1, Infinity);
      timeline.push({ ...scene, startSeconds: cursor, duration });
      cursor += duration;
    }
    const count = Math.min(requestedCount, timeline.length);
    const anchorIndexes = [];
    for (let index = 0; index < count; index++) {
      anchorIndexes.push(Math.min(timeline.length - 1, Math.floor(index * timeline.length / count)));
    }
    const seen = new Set();
    return [...new Set(anchorIndexes)].map(anchorIndex => {
      const selected = [timeline[anchorIndex]];
      let total = selected[0].duration;
      let next = anchorIndex + 1;
      while (total < 20 && next < timeline.length && total + timeline[next].duration <= 60) {
        selected.push(timeline[next]);
        total += timeline[next].duration;
        next++;
      }
      let previous = anchorIndex - 1;
      while (total < 15 && previous >= 0 && total + timeline[previous].duration <= 60) {
        selected.unshift(timeline[previous]);
        total += timeline[previous].duration;
        previous--;
      }
      return {
        scenes: selected,
        startSeconds: selected[0].startSeconds,
        duration: Math.min(180, total)
      };
    }).filter(window => {
      const key = window.startSeconds + ':' + window.duration;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  async update(productionId, clipId, input = {}) {
    const clip = await this.requireClip(productionId, clipId);
    if (['approved', 'scheduled', 'uploading', 'published', 'reconciliation_required'].includes(clip.status)) {
      const error = new Error('This Short is locked after approval');
      error.status = 409;
      throw error;
    }
    if (clip.status === 'rendering' || this.rendering.has(clipId)) {
      throw Object.assign(new Error('Wait for the Short to finish rendering before editing'), { status: 409 });
    }
    const changes = {};
    if (input.title !== undefined) {
      if (typeof input.title !== 'string') throw new Error('Short title must be text');
      const title = input.title.trim();
      if (!title || Array.from(title).length > 100) throw new Error('Short title must be between 1 and 100 characters');
      changes.title = title;
    }
    if (input.description !== undefined) {
      if (typeof input.description !== 'string') throw new Error('Short description must be text');
      changes.description = Array.from(input.description.trim()).slice(0, 5000).join('');
    }
    if (input.tags !== undefined) {
      if (!Array.isArray(input.tags) && typeof input.tags !== 'string') throw new Error('Invalid Short tags');
      changes.tags = normalizeTags(input.tags);
    }
    if (input.layout !== undefined) {
      if (!LAYOUTS.has(input.layout)) throw new Error('Short layout must be blur, crop, or stacked');
      changes.layout = input.layout;
    }
    if (input.publishTime !== undefined) {
      const date = validTime(input.publishTime);
      changes.publishTime = date.toISOString();
    }
    if (input.privacyStatus !== undefined) {
      if (!['private', 'unlisted', 'public'].includes(input.privacyStatus)) throw new Error('Short privacy is invalid');
      changes.privacyStatus = input.privacyStatus;
    }
    if (clip.status === 'rendered' && changes.layout !== undefined && changes.layout !== clip.layout) {
      changes.status = 'proposed';
      changes.outputPath = null;
      changes.captionsPath = null;
    }
    return this.db.updateShortClip(clipId, changes);
  }

  async render(productionId, clipId) {
    if (this.rendering.has(clipId)) throw Object.assign(new Error('Already rendering this Short'), { status: 409 });
    this.rendering.add(clipId);
    try { return await this.renderClip(productionId, clipId); }
    finally { this.rendering.delete(clipId); }
  }

  async renderClip(productionId, clipId) {
    const bundle = await this.requireSource(productionId);
    const clip = await this.requireClip(productionId, clipId);
    if (['approved', 'scheduled', 'uploading', 'published', 'reconciliation_required'].includes(clip.status)) {
      const error = new Error('This Short is locked after approval');
      error.status = 409;
      throw error;
    }
    const sourceVideo = bundle.assets?.finalVideo?.path;
    await this.requireFile(sourceVideo, 'The approved source MP4 is missing');
    const byId = new Map((bundle.scenes || []).map(scene => [scene.id, scene]));
    const sourceScenes = clip.sourceSceneIds.map(id => byId.get(id));
    if (!sourceScenes.length || sourceScenes.some(scene => !scene)) {
      throw new Error('Selected scenes no longer exist. Regenerate the Short draft from the current scenes.');
    }

    const directory = path.join(this.dataRoot, productionId);
    await fs.mkdir(directory, { recursive: true });
    const outputPath = path.join(directory, `${clip.id}.mp4`);
    const captions = this.buildCaptions(sourceScenes, clip.duration);
    const captionsPath = captions ? path.join(directory, `${clip.id}.srt`) : null;
    if (captionsPath) await fs.writeFile(captionsPath, captions, 'utf8');
    await this.db.updateShortClip(clip.id, { status: 'rendering', error: null });

    try {
      const filter = this.videoFilter(clip.layout, captionsPath);
      await this.runFFmpeg([
        '-y', '-ss', String(clip.startSeconds), '-i', sourceVideo, '-t', String(clip.duration),
        '-filter_complex', filter, '-map', '[shortv]', '-map', '0:a:0?',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21',
        '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', '-shortest', outputPath
      ]);
      const { stdout } = await this.runFFmpeg(['-v', 'error', '-xerror', '-progress', 'pipe:1',
        '-i', outputPath, '-map', '0:v:0', '-map', '0:a?', '-fps_mode', 'passthrough', '-f', 'null', '-']);
      const frames = Number([...stdout.matchAll(/^frame=\s*(\d+)/gm)].at(-1)?.[1]);
      // All layouts render at 30 fps. Allow one frame at the trim boundary.
      if (!frames || Math.abs(frames - clip.duration * 30) > 1) throw new Error('Short duration mismatch. Check the source length and regenerate the excerpt.');
      const stats = await fs.stat(outputPath);
      if (!stats.isFile() || stats.size <= 0) throw new Error('FFmpeg returned an empty Short');
      return this.db.updateShortClip(clip.id, {
        status: 'rendered', outputPath, captionsPath, error: null,
        renderedAt: new Date().toISOString()
      });
    } catch (error) {
      await this.db.updateShortClip(clip.id, { status: 'failed', error: error.message });
      throw error;
    }
  }

  videoFilter(layout, captionsPath) {
    let subtitles = '';
    if (captionsPath) {
      const escapedCaptions = path.resolve(captionsPath)
        .replaceAll('\\', '/')
        .replaceAll(':', '\\:')
        .replaceAll("'", "'\\\\\\''");
      subtitles = `,subtitles='${escapedCaptions}':force_style='FontName=Arial,FontSize=18,Bold=1,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=3,Shadow=1,Alignment=2,MarginV=170'`;
    }
    if (layout === 'crop') {
      return `[0:v]scale=${this.width}:${this.height}:force_original_aspect_ratio=increase,crop=${this.width}:${this.height}${subtitles},fps=30,format=yuv420p[shortv]`;
    }
    if (layout === 'stacked') {
      const foregroundHeight = Math.round(this.height * 0.56);
      const y = Math.round(this.height * 0.13);
      return `[0:v]split=2[bg][fg];` +
        `[bg]scale=${this.width}:${this.height}:force_original_aspect_ratio=increase,crop=${this.width}:${this.height},boxblur=28:3[soft];` +
        `[fg]scale=${this.width}:${foregroundHeight}:force_original_aspect_ratio=decrease[front];` +
        `[soft][front]overlay=(W-w)/2:${y}${subtitles},fps=30,format=yuv420p[shortv]`;
    }
    return `[0:v]split=2[bg][fg];` +
      `[bg]scale=${this.width}:${this.height}:force_original_aspect_ratio=increase,crop=${this.width}:${this.height},boxblur=28:3[soft];` +
      `[fg]scale=${this.width}:${this.height}:force_original_aspect_ratio=decrease[front];` +
      `[soft][front]overlay=(W-w)/2:(H-h)/2${subtitles},fps=30,format=yuv420p[shortv]`;
  }

  buildCaptions(scenes, duration) {
    if (scenes.length > 1 && scenes.some(s => s.narrationStatus === 'intentional_silence')) {
      let cursor = 0, number = 0;
      const limit = Math.floor(duration * 1000);
      const weights = scenes.map(s => Number(s.duration) > 0 ? Number(s.duration) : 1);
      const scale = Math.min(1, duration / weights.reduce((a,b) => a+b, 0));
      const lines = [];
      for (const [i, scene] of scenes.entries()) {
        const start = cursor;
        cursor = Math.min(limit, cursor + Math.round(weights[i] * scale * 1000));
        if (scene.narrationStatus === 'intentional_silence' || cursor <= start) continue;
        const words = String(scene.scriptText || '').trim().split(/\s+/).filter(Boolean);
        const count = Math.min(cursor - start, Math.ceil(words.length / 7));
        const time = n => srtTime(start + Math.round((cursor - start) * n / count));
        for (let n = 0; n < count; n++) {
          const phrase = words.slice(Math.floor(n*words.length/count),Math.floor((n+1)*words.length/count)).join(' ');
          lines.push(`${++number}\n${time(n)} --> ${time(n+1)}\n${phrase}\n`);
        }
      }
      return lines.join('\n');
    }
    const chunks = [];
    let intentionalSilence = false;
    for (const scene of scenes) {
      if (scene.narrationStatus === 'intentional_silence') {
        intentionalSilence = true;
        continue;
      }
      const words = String(scene.scriptText || scene.label || '').trim().split(/\s+/).filter(Boolean);
      for (let index = 0; index < words.length; index += 7) chunks.push(words.slice(index, index + 7).join(' '));
    }
    if (!chunks.length) {
      if (intentionalSilence) return '';
      chunks.push('Watch the full video for more.');
    }
    const durationMs = Number(duration ?? 1) * 1000;
    const lastMs = Math.floor(durationMs);
    if (!Number.isSafeInteger(lastMs) || lastMs < 1) {
      throw new RangeError('Short captions require a finite duration of at least one millisecond');
    }
    // A cue needs at least one whole millisecond. Group adjacent chunks only
    // when there are more chunks than available milliseconds.
    const cueCount = Math.min(chunks.length, lastMs);
    const boundary = index => Math.min(
      Math.round(index * durationMs / cueCount),
      lastMs - (cueCount - index)
    );
    return Array.from({ length: cueCount }, (_, index) => {
      const first = Math.floor(index * chunks.length / cueCount);
      const next = Math.floor((index + 1) * chunks.length / cueCount);
      const text = chunks.slice(first, next).join(' ');
      // Reuse the exact same boundary for consecutive cues; never extend a
      // cue beyond the next start or round the final timestamp past the clip.
      return `${index + 1}\n${srtTime(boundary(index))} --> ${srtTime(boundary(index + 1))}\n${text}\n`;
    }).join('\n');
  }

  async approve(productionId, clipId, input = {}) {
    if (input.confirmed !== true) {
      const error = new Error('Confirm the inherited evidence and Short schedule before approval');
      error.status = 409;
      error.code = 'SHORT_APPROVAL_REQUIRED';
      throw error;
    }
    const bundle = await this.requireSource(productionId);
    const clip = await this.requireClip(productionId, clipId);
    if (bundle.review_status !== 'approved') {
      const error = new Error('Approve the source production before scheduling its Shorts');
      error.status = 409;
      throw error;
    }
    const evidence = this.inheritedEvidence(bundle);
    if (!evidence.ready) {
      const error = new Error(`Source evidence is incomplete: ${evidence.blockingReasons.join(', ')}`);
      error.status = 409;
      throw error;
    }
    if (clip.status !== 'rendered') {
      const error = new Error('Render the current Short draft before approval');
      error.status = 409;
      throw error;
    }
    await this.requireFile(clip.outputPath, 'The rendered Short MP4 is missing');
    const publishTime = validTime(input.publishTime === undefined ? clip.publishTime : input.publishTime);
    const privacyStatus = input.privacyStatus || clip.privacyStatus || 'private';
    if (!['private', 'unlisted', 'public'].includes(privacyStatus)) throw new Error('Short privacy is invalid');
    const parentUrl = bundle.schedule?.youtube_url || bundle.schedule?.youtubeUrl;
    const suffix = parentUrl ? `\n\nWatch the full video: ${parentUrl}` : '';
    const description = parentUrl && !clip.description.includes(parentUrl) &&
      Array.from(clip.description + suffix).length <= 5000 ? clip.description + suffix : clip.description;
    const audio = bundle.assets?.audio || {};
    const schedule = await this.publishing.scheduleContent({
      id: clip.id,
      script: { title: clip.title },
      seo: {
        title: clip.title,
        description,
        tags: [...new Set([...(clip.tags || []), 'Shorts'])]
      },
      assets: {
        finalVideo: { path: clip.outputPath, simulated: false, aspectRatio: '9:16', duration: clip.duration },
        audio,
        captions: clip.captionsPath ? { path: clip.captionsPath } : null,
        thumbnail: null
      },
      scheduledPublishTime: publishTime.toISOString(),
      priority: 60,
      privacyStatus,
      containsSyntheticMedia: evidence.containsSyntheticMedia,
      contentType: 'short',
      sourceProductionId: productionId,
      shortClipId: clip.id
    });
    if (!schedule) {
      const error = new Error('The Short could not be scheduled because its rendered media or narration evidence is incomplete');
      error.status = 409;
      throw error;
    }
    return this.db.updateShortClip(clip.id, {
      status: 'scheduled', publishTime: publishTime.toISOString(), privacyStatus,
      inheritedEvidence: evidence, approvedAt: new Date().toISOString(), scheduleId: schedule.id,
      error: null
    });
  }

  inheritedEvidence(bundle) {
    const blockingReasons = [];
    if (bundle.review_status !== 'approved') blockingReasons.push('source approval');
    if (!['verified', 'not_required'].includes(bundle.provenance?.status || 'not_required')) blockingReasons.push('provenance review');
    const unlicensed = (bundle.scenes || []).filter(scene => scene.assetOrigin === 'uploaded' && !scene.rightsConfirmed);
    if (unlicensed.length) blockingReasons.push('media rights');
    const stale = (bundle.scenes || []).filter(scene =>
      !['ready'].includes(scene.status) || !['current', 'intentional_silence'].includes(scene.narrationStatus)
    );
    if (stale.length) blockingReasons.push('current scene evidence');
    return {
      ready: blockingReasons.length === 0,
      blockingReasons,
      sourceReviewStatus: bundle.review_status || 'needs_review',
      provenanceStatus: bundle.provenance?.status || 'not_required',
      rightsConfirmed: unlicensed.length === 0,
      containsSyntheticMedia: bundle.provenance?.containsSyntheticMedia === true,
      capturedAt: new Date().toISOString()
    };
  }

  nextPublishBase(bundle) {
    const sourceTime = new Date(bundle.schedule?.publish_time || bundle.schedule?.published_at || bundle.scheduled_publish_time || Date.now());
    const minimum = new Date(Date.now() + 3600000);
    const candidate = Number.isNaN(sourceTime.getTime()) ? minimum : new Date(sourceTime.getTime() + 86400000);
    return candidate > minimum ? candidate : minimum;
  }

  async requireSource(productionId) {
    const bundle = await this.db.getProductionBundle(productionId);
    if (!bundle) {
      const error = new Error('Source production not found');
      error.status = 404;
      throw error;
    }
    if (!bundle.assets?.finalVideo?.path || bundle.assets.finalVideo.simulated) {
      const error = new Error('A real source MP4 is required before creating Shorts');
      error.status = 409;
      throw error;
    }
    return bundle;
  }

  async requireClip(productionId, clipId) {
    const clip = await this.db.getShortClip(clipId);
    if (!clip || clip.productionId !== productionId) {
      const error = new Error('Short draft not found');
      error.status = 404;
      throw error;
    }
    return clip;
  }

  async requireFile(filePath, message) {
    try {
      const stats = await fs.stat(filePath);
      if (!stats.isFile() || stats.size <= 0) throw new Error(message);
    } catch (_error) {
      const error = new Error(message);
      error.status = 409;
      throw error;
    }
  }
}

module.exports = { ShortsRepurposingService, LAYOUTS };
