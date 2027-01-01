const fs = require('fs').promises;

const { runFFmpeg } = require('./ffmpeg');
const sharp = require('sharp');

const GENERATION_STAGES = [
  'strategy',
  'script',
  'thumbnail',
  'seo',
  'production',
  'quality_review'
];

class GenerationRecoveryService {
  constructor(db, options = {}) {
    this.db = db;
    this.updateJobStage = options.updateJobStage || (async () => null);
    this.logger = options.logger || { info() {}, warn() {} };
    const configured = options.maxAttempts ?? process.env.GENERATION_STAGE_MAX_ATTEMPTS;
    const attempts = typeof configured === 'string' ? Number(configured) : configured;
    this.maxAttempts = Number.isSafeInteger(attempts) && attempts > 0 ? attempts : 2;
    const delay = Number(options.baseDelayMs ?? process.env.GENERATION_RETRY_BASE_MS ?? 1000);
    this.baseDelayMs = Number.isFinite(delay) && delay >= 0 ? delay : 1000;
  }

  async run(jobId, stage, progress, producer) {
    if (!GENERATION_STAGES.includes(stage)) throw new Error(`Unknown generation stage: ${stage}`);
    const checkpoint = await this.db.getGenerationCheckpoint(jobId, stage);
    if (checkpoint?.status === 'completed') {
      if (await this.validateArtifact(stage, checkpoint.artifact)) {
        await this.markReused(jobId, stage, progress);
        this.logger.info(`Reusing verified ${stage} checkpoint for ${jobId}`);
        return checkpoint.artifact;
      }
      const stageIndex = GENERATION_STAGES.indexOf(stage);
      await this.db.deleteGenerationCheckpoints(jobId, GENERATION_STAGES.slice(stageIndex + 1));
      await this.db.saveGenerationCheckpoint(jobId, stage, {
        status: 'invalid',
        error: 'The saved artifact is missing or no longer valid',
        completedAt: null
      });
    }

    let lastError;
    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      await this.updateJobStage(jobId, stage, progress, { attempt });
      const startedAt = new Date().toISOString();
      await this.db.saveGenerationCheckpoint(jobId, stage, {
        status: 'running',
        error: null,
        startedAt,
        completedAt: null,
        incrementAttempt: true
      });
      try {
        const artifact = await producer();
        if (!await this.validateArtifact(stage, artifact)) {
          throw new Error(`${stage} produced an incomplete or missing artifact`);
        }
        await this.db.saveGenerationCheckpoint(jobId, stage, {
          status: 'completed',
          artifact,
          error: null,
          completedAt: new Date().toISOString()
        });
        return artifact;
      } catch (error) {
        lastError = error;
        await this.db.saveGenerationCheckpoint(jobId, stage, {
          status: error.code === 'JOB_CANCELLED' ? 'cancelled' : 'failed',
          error: error.message,
          completedAt: new Date().toISOString()
        });
        if (error.code === 'JOB_CANCELLED' || attempt >= this.maxAttempts || !this.isRetryable(error)) throw error;
        const delayMs = this.baseDelayMs * (2 ** (attempt - 1));
        this.logger.warn(`${stage} failed transiently; retrying in ${delayMs}ms: ${error.message}`);
        if (delayMs) await new Promise(resolve => setTimeout(resolve, delayMs));
      }
    }
    throw lastError;
  }

  async validateArtifact(stage, artifact) {
    if (!artifact || typeof artifact !== 'object') return false;
    const text = value => typeof value === 'string' && value.trim().length > 0;
    if (stage === 'strategy') return text(artifact.topic);
    if (stage === 'script') {
      const sections = artifact.mainContent?.sections;
      const hasText = Array.isArray(sections) && sections.some(section =>
        text(section?.content) || (Array.isArray(section?.content) && section.content.some(text)));
      return text(artifact.title) && (text(artifact.fullScript) || text(artifact.mainContent) || hasText);
    }
    if (stage === 'thumbnail') return this.validatePathArtifact(artifact.path);
    if (stage === 'seo') return text(artifact.title) && text(artifact.description) && Array.isArray(artifact.tags) && artifact.tags.every(text);
    if (stage === 'production') {
      const finalVideo = artifact.assets?.finalVideo;
      return Boolean(artifact.id && finalVideo?.path && await this.readableVideo(finalVideo.path));
    }
    if (stage === 'quality_review') return text(artifact.contentId) && ['needs_review', 'approved', 'needs_attention'].includes(artifact.reviewStatus);
    return false;
  }

  async validatePathArtifact(filePath) {
    try {
      if (typeof filePath !== 'string' || !(await fs.stat(filePath)).isFile()) return false;
      const image = sharp(filePath, { failOn: 'warning' });
      const { format } = await image.metadata();
      if (!['png', 'jpeg', 'webp', 'avif', 'heif', 'gif'].includes(format)) return false;
      await image.resize(1, 1).raw().toBuffer();
      return true;
    } catch { return false; }
  }

  async readableVideo(filePath) {
    try {
      if (typeof filePath !== 'string' || !(await fs.stat(filePath)).isFile()) return false;
      // Require a decoded, non-cover-art frame. Audio and a filename alone prove nothing.
      const { stdout } = await runFFmpeg(['-nostdin', '-v', 'error', '-xerror', '-protocol_whitelist', 'file',
        '-f', 'mov', '-i', filePath, '-map', '0:V:0', '-frames:v', '1', '-f', 'framecrc', '-']);
      return /^0,/m.test(stdout);
    } catch (_error) {
      return false;
    }
  }

  isRetryable(error) {
    const status = Number(error.status || error.statusCode || error.response?.status || 0);
    if ([408, 425, 429].includes(status) || status >= 500) return true;
    const code = String(error.code || '').toUpperCase();
    return ['ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ETIMEDOUT', 'ENETUNREACH', 'EAI_AGAIN'].includes(code);
  }

  async markReused(jobId, stage, progress) {
    const job = await this.db.getGenerationJob(jobId);
    const reusedStages = Array.from(new Set([...(job?.details?.reusedStages || []), stage]));
    await this.updateJobStage(jobId, stage, progress, { reusedStages });
  }

  resumePoint(checkpoints = []) {
    const byStage = new Map(checkpoints.map(checkpoint => [checkpoint.stage, checkpoint]));
    return GENERATION_STAGES.find(stage => byStage.get(stage)?.status !== 'completed') || 'quality_review';
  }

  async resetFrom(jobId, requestedStage) {
    if (!GENERATION_STAGES.includes(requestedStage)) throw new Error('Resume stage is not supported');
    const index = GENERATION_STAGES.indexOf(requestedStage);
    await this.db.deleteGenerationCheckpoints(jobId, GENERATION_STAGES.slice(index));
  }
}

module.exports = { GenerationRecoveryService, GENERATION_STAGES };
