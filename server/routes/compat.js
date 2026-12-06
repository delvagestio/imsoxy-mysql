import { Router } from 'express';
import { execute, withTransaction } from '../config/database.js';
import * as authCtrl from '../controllers/authController.js';
import * as baCtrl from '../controllers/baController.js';
import * as fuCtrl from '../controllers/fuController.js';
import * as gateCtrl from '../controllers/gateController.js';
import { getHolidays } from '../controllers/holidayController.js';
import * as mediaCtrl from '../controllers/mediaController.js';
import * as notifCtrl from '../controllers/notifController.js';
import * as poCtrl from '../controllers/poController.js';
import * as schedCtrl from '../controllers/scheduleController.js';
import * as skuCtrl from '../controllers/skuController.js';
import * as unlCtrl from '../controllers/unloadingController.js';
import { createCompatRbacMiddleware, invalidateRolePermissionCache } from '../middleware/rbacMiddleware.js';
import sseHub from '../sse/sseHub.js';
import {
  invokeController,
  sendCompatList,
  sendCompatMap,
  sendCompatSingle,
  sendCompatWrite,
} from '../utils/compatAdapter.js';
import { logger } from '../utils/logger.js';
import { invalidateCache } from '../utils/readCache.js';

const router = Router();
router.use(createCompatRbacMiddleware());

function requireAuthForMetaWrite(req, res, next) {
  if (process.env.STRICT_RBAC === 'true' && !req.authUser) {
    return res.status(401).json({
      success: false,
      message: 'Autentikasi diperlukan untuk memperbarui sinkronisasi'
    });
  }
  return next();
}

function withIdBody(req, fallbackIdKey = null) {
  const body = { ...(req.body || {}) };
  body.id = req.params.id || body.id || (fallbackIdKey ? body[fallbackIdKey] : undefined);
  return body;
}

async function runCompatBatch(req, res, entries, controllerFn, mapEntryToOverrides) {
  try {
    for (const entry of entries) {
      const overrides = mapEntryToOverrides(entry);
      if (!overrides) continue;
      const { statusCode, payload } = await invokeController(controllerFn, req, overrides);
      if (statusCode >= 400) {
        (req.log || logger).warn({ statusCode, path: req.originalUrl, payload }, 'Compat batch item rejected');
        if (statusCode === 401 || statusCode === 403 || statusCode === 423) {
          return res.status(statusCode).json(payload);
        }
      }
    }
    return null;
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}

router.get('/meta.json', (req, res) => {
  if (req.headers.accept && req.headers.accept.includes('text/event-stream')) {
    return sseHub.addClient(req, res);
  }
  return res.json(sseHub.getMeta());
});

router.patch('/meta.json', requireAuthForMetaWrite, async (req, res) => {
  try {
    const updated = await sseHub.updateMeta(req.body || {});
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/meta_db8.json', (req, res) => {
  res.json({ masterSkuUpdatedAt: sseHub.getMeta().masterSkuUpdatedAt || Date.now() });
});

router.patch('/meta_db8.json', requireAuthForMetaWrite, async (req, res) => {
  const ts = req.body?.masterSkuUpdatedAt || Date.now();
  await sseHub.updateMeta({ masterSkuUpdatedAt: ts });
  res.json({ masterSkuUpdatedAt: ts });
});

router.get('/meta_db9.json', (req, res) => {
  res.json({ scheduleUpdatedAt: sseHub.getMeta().scheduleUpdatedAt || Date.now() });
});

router.patch('/meta_db9.json', requireAuthForMetaWrite, async (req, res) => {
  const ts = req.body?.scheduleUpdatedAt || Date.now();
  await sseHub.updateMeta({ scheduleUpdatedAt: ts });
  res.json({ scheduleUpdatedAt: ts });
});

router.get('/meta_db11.json', (req, res) => {
  res.json({ fuSellerUpdatedAt: sseHub.getMeta().fuSellerUpdatedAt || Date.now() });
});

router.patch('/meta_db11.json', requireAuthForMetaWrite, async (req, res) => {
  const ts = req.body?.fuSellerUpdatedAt || Date.now();
  await sseHub.updateMeta({ fuSellerUpdatedAt: ts });
  res.json({ ...(req.body || {}), fuSellerUpdatedAt: ts });
});

router.put('/meta_db11.json', requireAuthForMetaWrite, async (req, res) => {
  const ts = req.body?.fuSellerUpdatedAt || Date.now();
  await sseHub.updateMeta({ fuSellerUpdatedAt: ts });
  res.json({ ...(req.body || {}), fuSellerUpdatedAt: ts });
});

router.get('/meta_db12.json', (req, res) => {
  res.json({ createPoUpdatedAt: sseHub.getMeta().createPoUpdatedAt || Date.now() });
});

router.patch('/meta_db12.json', requireAuthForMetaWrite, async (req, res) => {
  const ts = req.body?.createPoUpdatedAt || Date.now();
  await sseHub.updateMeta({ createPoUpdatedAt: ts });
  res.json({ ...(req.body || {}), createPoUpdatedAt: ts });
});

router.put('/meta_db12.json', requireAuthForMetaWrite, async (req, res) => {
  const ts = req.body?.createPoUpdatedAt || Date.now();
  await sseHub.updateMeta({ createPoUpdatedAt: ts });
  res.json({ ...(req.body || {}), createPoUpdatedAt: ts });
});

router.get('/roles.json', (req, res) => sendCompatList(authCtrl.getRoles, req, res));

router.put('/roles.json', async (req, res) => {
  const roles = Array.isArray(req.body)
    ? req.body
    : (typeof req.body === 'object' && req.body ? Object.values(req.body) : []);
  const errRes = await runCompatBatch(req, res, roles, authCtrl.saveRole, (r) => {
    const roleName = r?.roleName || r?.name;
    if (!roleName) return null;
    return { body: { ...r, roleName } };
  });
  if (errRes) return errRes;
  await sseHub.updateMeta({ rolesUpdatedAt: Date.now() });
  return res.json(roles);
});

router.delete('/roles/:name.json', async (req, res) => {
  try {
    const { name } = req.params;
    await execute('DELETE FROM roles WHERE role_name = ? AND is_system = 0', [name]);
    invalidateRolePermissionCache(name);
    invalidateCache('roles:');
    await sseHub.updateMeta({ rolesUpdatedAt: Date.now() });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/users.json', (req, res) => sendCompatList(authCtrl.getUsers, req, res));

router.put('/users.json', async (req, res) => {
  const users = Array.isArray(req.body)
    ? req.body
    : (typeof req.body === 'object' && req.body ? Object.values(req.body) : []);
  const errRes = await runCompatBatch(req, res, users, authCtrl.saveUser, (u) => {
    if (!u?.username) return null;
    return { body: u };
  });
  if (errRes) return errRes;
  await sseHub.updateMeta({ usersUpdatedAt: Date.now() });
  return res.json(users);
});

router.delete('/users/:username.json', (req, res) => sendCompatWrite(authCtrl.deleteUser, req, res));

router.get('/queues_gate.json', (req, res) => sendCompatMap(gateCtrl.getAllGate, req, res));
router.get('/queues_gate/:id.json', (req, res) => sendCompatSingle(gateCtrl.getSingleGate, req, res, null));
router.put('/queues_gate/:id.json', (req, res) => {
  const body = withIdBody(req);
  return sendCompatWrite(gateCtrl.saveGate, req, res, { overrides: { body }, successBody: body });
});

async function handleGateMapBatch(req, res) {
  const map = req.body || {};
  const errRes = await runCompatBatch(req, res, Object.values(map), gateCtrl.saveGate, (r) => {
    if (!r?.id) return null;
    return { body: r };
  });
  return errRes || res.json(map);
}

router.patch('/queues_gate.json', handleGateMapBatch);
router.put('/queues_gate.json', handleGateMapBatch);
router.delete('/queues_gate/:id.json', (req, res) => sendCompatWrite(gateCtrl.deleteGate, req, res));
router.delete('/queues/:id.json', (req, res) => sendCompatWrite(gateCtrl.deleteGate, req, res));
router.delete('/queues.json', (req, res) => res.json({ success: true }));

router.get('/queues_unloading.json', (req, res) => sendCompatMap(unlCtrl.getAllUnloading, req, res));
router.get('/queues_unloading/:id.json', (req, res) => sendCompatSingle(unlCtrl.getSingleUnloading, req, res, null));
router.put('/queues_unloading/:id.json', (req, res) => {
  const body = withIdBody(req);
  return sendCompatWrite(unlCtrl.saveUnloading, req, res, { overrides: { body }, successBody: body });
});

async function handleUnloadingMapBatch(req, res) {
  const map = req.body || {};
  const errRes = await runCompatBatch(req, res, Object.values(map), unlCtrl.saveUnloading, (u) => {
    if (!u?.id) return null;
    return { body: u };
  });
  return errRes || res.json(map);
}

router.patch('/queues_unloading.json', handleUnloadingMapBatch);
router.put('/queues_unloading.json', handleUnloadingMapBatch);
router.delete('/queues_unloading/:id.json', (req, res) => sendCompatWrite(unlCtrl.deleteUnloading, req, res));

router.get('/photos_gate/:id.json', (req, res) => sendCompatSingle(mediaCtrl.getGatePhotos, req, res, null));
router.patch('/photos_gate/:id.json', (req, res) => sendCompatWrite(mediaCtrl.saveGatePhotos, req, res));
router.put('/photos_gate/:id.json', (req, res) => sendCompatWrite(mediaCtrl.saveGatePhotos, req, res));
router.delete('/photos_gate/:id.json', (req, res) => sendCompatWrite(mediaCtrl.deleteGatePhotos, req, res));

router.get('/photos_unloading/:id.json', (req, res) => sendCompatSingle(mediaCtrl.getUnloadingPhotos, req, res, null));
router.patch('/photos_unloading/:id.json', (req, res) => sendCompatWrite(mediaCtrl.saveUnloadingPhotos, req, res));
router.put('/photos_unloading/:id.json', (req, res) => sendCompatWrite(mediaCtrl.saveUnloadingPhotos, req, res));
router.delete('/photos_unloading/:id.json', (req, res) => sendCompatWrite(mediaCtrl.deleteUnloadingPhotos, req, res));

router.get('/fu_photos/:id.json', (req, res) => sendCompatSingle(fuCtrl.getFuPhotos, req, res, {}));
router.put('/fu_photos/:id.json', (req, res) =>
  sendCompatWrite(fuCtrl.saveFuPhotos, req, res, { successBody: req.body || { success: true } })
);
router.patch('/fu_photos/:id.json', (req, res) =>
  sendCompatWrite(fuCtrl.saveFuPhotos, req, res, { successBody: req.body || { success: true } })
);
router.delete('/fu_photos/:id.json', async (req, res) => {
  try {
    await execute('UPDATE inbound_followup_submissions SET fotos = NULL, has_foto = 0, foto_count = 0 WHERE fu_header_id = ?', [req.params.id]);
    await sseHub.broadcast({ fuSellerUpdatedAt: Date.now(), lastRecordId: req.params.id, lastAction: 'FU_PHOTOS_DELETE' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/pdf_sj_do/:id.json', (req, res) => sendCompatSingle(mediaCtrl.getPdfDocument, req, res, null));
router.put('/pdf_sj_do/:id.json', (req, res) => sendCompatWrite(mediaCtrl.savePdfDocument, req, res));
router.delete('/pdf_sj_do/:id.json', (req, res) => sendCompatWrite(mediaCtrl.deletePdfDocument, req, res));

router.get('/meta_db6.json', (req, res) => res.json({ detailsUpdatedAt: Date.now() }));
router.patch('/meta_db6.json', requireAuthForMetaWrite, (req, res) => res.json({ detailsUpdatedAt: Date.now() }));

for (const baRoute of ['/ba_documents', '/ba_inbound']) {
  router.get(`${baRoute}.json`, (req, res) => sendCompatList(baCtrl.getAllBa, req, res));
  router.put(`${baRoute}/:id.json`, (req, res) => {
    const body = withIdBody(req);
    return sendCompatWrite(baCtrl.saveBa, req, res, { overrides: { body }, successBody: body });
  });
  router.delete(`${baRoute}/:id.json`, (req, res) => sendCompatWrite(baCtrl.deleteBa, req, res));
}

router.get('/schedule_inbound.json', (req, res) => sendCompatList(schedCtrl.getAllSchedules, req, res));
router.put('/schedule_inbound/:id.json', (req, res) => {
  const body = withIdBody(req);
  return sendCompatWrite(schedCtrl.saveSchedule, req, res, { overrides: { body }, successBody: body });
});
router.delete('/schedule_inbound/:id.json', (req, res) => sendCompatWrite(schedCtrl.deleteSchedule, req, res));

router.get('/master_sku.json', (req, res) => sendCompatList(skuCtrl.getAllSku, req, res));
router.put('/master_sku.json', (req, res) => {
  const list = Array.isArray(req.body) ? req.body : [];
  return sendCompatWrite(skuCtrl.batchSaveSku, req, res, {
    overrides: { body: { items: list } },
    successBody: list,
  });
});
router.put('/master_sku/:id.json', (req, res) => {
  const body = withIdBody(req, 'kodeSku');
  return sendCompatWrite(skuCtrl.saveSku, req, res, { overrides: { body }, successBody: body });
});
router.delete('/master_sku/:id.json', (req, res) => sendCompatWrite(skuCtrl.deleteSku, req, res));

router.get('/fu_seller.json', (req, res) => sendCompatSingle(fuCtrl.getAllFollowups, req, res, {}));
router.get('/fu_seller/:id.json', (req, res) => sendCompatSingle(fuCtrl.getSingleFollowup, req, res, null));
router.put('/fu_seller/:id.json', (req, res) => {
  const body = withIdBody(req);
  return sendCompatWrite(fuCtrl.saveFollowup, req, res, { overrides: { body }, successBody: body });
});
router.delete('/fu_seller/:id.json', (req, res) => sendCompatWrite(fuCtrl.deleteFollowup, req, res));

router.get('/fu_seller_photos/:id.json', async (req, res) => {
  try {
    const { statusCode, payload } = await invokeController(fuCtrl.getSingleFollowup, req, {
      params: { id: req.params.id },
    });
    if (statusCode >= 400) {
      return res.json({});
    }
    const photosMap = {};
    for (const sub of payload?.data?.submissions || []) {
      if (Array.isArray(sub.fotos) && sub.fotos.length > 0) {
        photosMap[sub.id || sub.submissionId] = sub.fotos;
      }
    }
    return res.json(photosMap);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.get('/fu_tickets/:id.json', (req, res) => sendCompatSingle(fuCtrl.getFuTickets, req, res, {}));
router.put('/fu_tickets/:id.json', async (req, res) => {
  const map = req.body || {};
  const errRes = await runCompatBatch(req, res, Object.entries(map), fuCtrl.saveFuTicket, ([tktId, tktObj]) => {
    if (!tktObj || typeof tktObj !== 'object') return null;
    return {
      params: { id: req.params.id, ticketId: tktId },
      body: { ...tktObj, ticketId: tktObj.ticketId || tktId, recordId: req.params.id },
    };
  });
  return errRes || res.json(map);
});
router.put('/fu_tickets/:id/:ticketId.json', (req, res) => {
  const body = req.body || {};
  return sendCompatWrite(fuCtrl.saveFuTicket, req, res, {
    overrides: {
      params: { id: req.params.id, ticketId: req.params.ticketId },
      body: { ...body, ticketId: req.params.ticketId || body.ticketId, recordId: req.params.id },
    },
    successBody: body,
  });
});
router.delete('/fu_tickets/:id.json', async (req, res) => {
  try {
    await execute('DELETE FROM inbound_followup_submissions WHERE fu_header_id = ?', [req.params.id]);
    await sseHub.broadcast({ fuSellerUpdatedAt: Date.now(), lastRecordId: req.params.id, lastAction: 'FU_TICKETS_DELETE' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/fu_messages/:id.json', (req, res) => sendCompatSingle(fuCtrl.getFuMessages, req, res, {}));
router.put('/fu_messages/:id.json', async (req, res) => {
  const byTicket = req.body || {};
  const flattened = [];
  for (const [tktId, msgMap] of Object.entries(byTicket)) {
    if (!msgMap || typeof msgMap !== 'object') continue;
    for (const [mId, mObj] of Object.entries(msgMap)) {
      if (mObj && typeof mObj === 'object') {
        flattened.push({ tktId, mId, mObj });
      }
    }
  }
  const errRes = await runCompatBatch(req, res, flattened, fuCtrl.saveFuMessage, ({ tktId, mId, mObj }) => ({
    params: { id: req.params.id, ticketId: tktId, msgId: mId },
    body: { ...mObj, messageId: mObj.messageId || mId, ticketId: tktId, recordId: req.params.id },
  }));
  return errRes || res.json(byTicket);
});
router.put('/fu_messages/:id/:ticketId/:msgId.json', (req, res) => {
  const body = req.body || {};
  return sendCompatWrite(fuCtrl.saveFuMessage, req, res, {
    overrides: {
      params: { id: req.params.id, ticketId: req.params.ticketId, msgId: req.params.msgId },
      body: {
        ...body,
        messageId: req.params.msgId || body.messageId,
        ticketId: req.params.ticketId || body.ticketId,
        recordId: req.params.id,
      },
    },
    successBody: body,
    useDataField: true,
  });
});
router.delete('/fu_messages/:id.json', async (req, res) => {
  try {
    await execute('UPDATE inbound_followup_submissions SET messages_json = NULL WHERE fu_header_id = ?', [req.params.id]);
    await sseHub.broadcast({ fuSellerUpdatedAt: Date.now(), lastRecordId: req.params.id, lastAction: 'FU_MESSAGES_DELETE' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/po_templates.json', (req, res) => sendCompatMap(poCtrl.getAllPoTemplates, req, res));
router.get('/po_templates/:id.json', (req, res) => sendCompatSingle(poCtrl.getSinglePoTemplate, req, res, null));
router.put('/po_templates/:id.json', (req, res) => {
  const body = withIdBody(req);
  return sendCompatWrite(poCtrl.savePoTemplate, req, res, {
    overrides: { params: { id: req.params.id }, body },
    successBody: body,
    useDataField: true,
  });
});
router.delete('/po_templates/:id.json', (req, res) => sendCompatWrite(poCtrl.deletePoTemplate, req, res));
router.delete('/po_templates.json', async (req, res) => {
  try {
    await withTransaction(async (conn) => {
      await conn.execute('DELETE FROM inbound_po_template_items');
      await conn.execute('DELETE FROM inbound_po_templates');
    });
    invalidateCache('po:');
    await sseHub.broadcast({ createPoUpdatedAt: Date.now(), lastRecordId: '', lastAction: 'CLEAR_DB12' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/notifications.json', (req, res) => sendCompatList(notifCtrl.getAllNotifications, req, res));
router.put('/notifications/:id.json', (req, res) => {
  const body = withIdBody(req);
  return sendCompatWrite(notifCtrl.saveNotification, req, res, { overrides: { body }, successBody: body });
});

router.get('/holidays.json', (req, res) => getHolidays(req, res));

export default router;
