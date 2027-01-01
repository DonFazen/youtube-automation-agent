const express = require('express');
const fs = require('node:fs');
const { CreatorStudioService } = require('./creator-studio-service');

function registerCreatorStudioAPI(studio, protect) {
  const service = new CreatorStudioService(studio.db);
  studio.creatorStudio = service;
  const base = '/api/studio';

  const handle = fn => async (req, res) => {
    try {
      return res.json({ success: true, result: await fn(req) });
    } catch (error) {
      const status = Number.isInteger(error.status) ? error.status : 500;
      const body = { error: status >= 500 ? 'Internal studio error' : error.message };
      if (error.currentRevision !== undefined) body.currentRevision = error.currentRevision;
      if (error.linkedProductions !== undefined) body.linkedProductions = error.linkedProductions;
      if (error.code !== undefined) body.code = error.code;
      if (error.ownerProductionId !== undefined) body.ownerProductionId = error.ownerProductionId;
      if (error.issues !== undefined) body.issues = error.issues;
      return res.status(status).json(body);
    }
  };

  // Honest capability & Free/Local matrix
  studio.app.get(`${base}/capabilities`, handle(() => service.getCapabilities(studio.setupRequired)));
  studio.app.get(`${base}/projects`, handle(() => service.listProjects()));

  // Script Studio
  studio.app.get(`${base}/projects/:id/scripts`, handle(req => service.getScripts(req.params.id)));
  studio.app.post(`${base}/projects/:id/scripts`, protect, handle(req => service.saveScriptRevision(req.params.id, req.body)));
  studio.app.post(`${base}/projects/:id/scripts/restore`, protect, handle(req => service.restoreScriptRevision(req.params.id, req.body?.revision)));

  // Centralized Media Asset Library
  studio.app.get(`${base}/assets`, handle(req => service.listAssets(req.query)));
  studio.app.post(
    `${base}/assets/upload`,
    protect,
    express.raw({ type: ['image/*', 'audio/*', 'video/*', 'text/*', 'application/json', 'application/octet-stream'], limit: '100mb' }),
    handle(req => {
      const safeDecode = v => { try { return decodeURIComponent(String(v || '')); } catch { return String(v || ''); } };
      let tags = [];
      try { tags = JSON.parse(req.get('x-asset-tags') || '[]'); } catch { tags = []; }
      return service.uploadAsset(req.body, {
        kind: req.get('x-asset-kind') || 'image',
        fileName: safeDecode(req.get('x-file-name') || 'asset'),
        name: req.get('x-asset-name') ? safeDecode(req.get('x-asset-name')) : undefined,
        productionId: req.get('x-production-id') || null,
        rightsStatus: req.get('x-rights-status') || 'creator_supplied',
        provenanceNote: req.get('x-provenance-note') ? safeDecode(req.get('x-provenance-note')) : '',
        tags
      });
    })
  );
  studio.app.patch(`${base}/assets/:assetId`, protect, handle(req => service.updateAsset(req.params.assetId, req.body)));
  studio.app.post(`${base}/assets/:assetId/reuse`, protect, handle(req => service.reuseAssetInProject(req.params.assetId, req.body?.productionId)));
  studio.app.delete(`${base}/assets/:assetId`, protect, handle(req => service.deleteAsset(req.params.assetId, { forceUnlink: req.body?.forceUnlink === true })));
  studio.app.get(`${base}/assets/:assetId/file`, async (req, res) => {
    try {
      const row = await service.getAssetRow(req.params.assetId);
      const fullPath = service.safePath(row.relative_path);
      if (!fs.existsSync(fullPath)) return res.status(404).json({ error: 'Asset file missing on disk' });
      res.type(row.mime_type);
      res.set('Cache-Control', 'private, max-age=300');
      return res.sendFile(fullPath, { acceptRanges: true });
    } catch (error) {
      return res.status(error.status || 404).json({ error: error.status ? error.message : 'Asset unavailable' });
    }
  });
  studio.app.get(`${base}/assets/:assetId/waveform`, handle(req => service.computeWaveform(req.params.assetId, req.query.bins)));

  // Thumbnail Studio
  studio.app.get(`${base}/thumbnails`, handle(req => service.listThumbnails(req.query)));
  studio.app.post(`${base}/thumbnails`, protect, handle(req => service.saveThumbnailProject(req.body, { requireBaseRevision: true })));
  studio.app.post(
    `${base}/thumbnails/:id/export`,
    protect,
    express.raw({ type: ['image/png', 'image/jpeg', 'application/octet-stream'], limit: '30mb' }),
    handle(req => service.exportThumbnailImage(req.params.id, req.body, req.get('x-export-format') || 'png', {
      productionId: req.get('x-production-id')
    }))
  );

  // Subtitle Editor
  studio.app.get(`${base}/projects/:id/subtitles`, handle(req => service.getSubtitles(req.params.id)));
  studio.app.put(`${base}/projects/:id/subtitles`, protect, handle(req => service.saveSubtitles(req.params.id, req.body)));

  // Export Center
  studio.app.get(`${base}/exports`, handle(req => service.listExports(req.query.limit)));
  studio.app.post(`${base}/exports`, protect, handle(req => service.createExport(req.body)));
  studio.app.get(`${base}/exports/:exportId/download`, async (req, res) => {
    try {
      const row = await service.getExportRow(req.params.exportId);
      const fullPath = service.safePath(row.relative_path, service.exportsDir);
      const status = service.exportFileStatus(row);
      if (status === 'missing') return res.status(404).json({ error: 'Export file missing on disk' });
      if (status === 'damaged') return res.status(409).json({ error: 'Export size changed. Create a new export.' });
      return res.download(fullPath, row.file_name);
    } catch (error) {
      return res.status(error.status || 404).json({ error: error.status ? error.message : 'Export unavailable' });
    }
  });

  // Autosave & Crash Recovery Drafts
  studio.app.get(`${base}/drafts/:scope`, handle(req => service.getDraft(req.params.scope)));
  studio.app.put(`${base}/drafts/:scope`, protect, handle(req => service.saveDraft(req.params.scope, req.body)));
  studio.app.delete(`${base}/drafts/:scope`, protect, handle(req => service.deleteDraft(req.params.scope)));

  return service;
}

module.exports = { registerCreatorStudioAPI };
