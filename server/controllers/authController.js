import { query, execute } from '../config/database.js';
import { hashPasswordScrypt, verifyPasswordScryptOrLegacy, signSessionToken } from '../utils/authSecurity.js';
import { formatDateSql } from '../utils/sqlDate.js';

export async function login(req, res) {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) {
      return res.status(400).json({ success: false, message: 'Username dan password wajib diisi' });
    }

    const users = await query('SELECT * FROM users WHERE username = ? LIMIT 1', [username]);
    if (users.length === 0) {
      req.recordLoginFailure?.();
      return res.status(401).json({ success: false, message: 'Username tidak ditemukan' });
    }

    const user = users[0];
    if (!user.is_active) {
      return res.status(403).json({ success: false, message: 'Akun ini telah dinonaktifkan' });
    }

    // Verifikasi password (mendukung plaintext asli maupun scrypt$ fallback)
    const isPlainMatch = user.password === password;
    const { valid: isHashMatch } = verifyPasswordScryptOrLegacy(password, user.password);
    if (!isPlainMatch && !isHashMatch) {
      req.recordLoginFailure?.();
      return res.status(401).json({ success: false, message: 'Password salah' });
    }

    req.clearLoginFailures?.();

    // Jika record masih berupa hash scrypt$, kembalikan ke plaintext asli saat login
    if (!isPlainMatch && isHashMatch) {
      await execute('UPDATE users SET password = ? WHERE username = ?', [password, user.username]);
    }

    // Ambil data permissions role terkait
    const roleRows = await query('SELECT * FROM roles WHERE role_name = ? LIMIT 1', [user.role]);
    const roleData = roleRows.length > 0 ? formatRoleRow(roleRows[0]) : null;
    const token = signSessionToken({ username: user.username, role: user.role });

    res.json({
      success: true,
      token,
      data: {
        username: user.username,
        password,
        fullName: user.full_name,
        role: user.role,
        email: user.email,
        phone: user.phone,
        department: user.department,
        birthDate: user.birth_date,
        gender: user.gender,
        isActive: Boolean(user.is_active),
        permissions: roleData,
        token
      }
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
}

export async function getUsers(req, res) {
  try {
    const rows = await query('SELECT id, username, password, full_name, role, email, phone, birth_date, gender, department, is_active FROM users ORDER BY username ASC');
    const formatted = rows.map(u => ({
      username: u.username,
      password: u.password || '123456',
      hasPassword: Boolean(u.password),
      fullName: u.full_name,
      role: u.role,
      email: u.email || '',
      phone: u.phone || '',
      birthDate: u.birth_date || '',
      gender: u.gender || '',
      department: u.department || '',
      isActive: Boolean(u.is_active)
    }));
    res.json({ success: true, data: formatted });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
}

export async function saveUser(req, res) {
  try {
    const u = req.body || {};
    if (!u.username) {
      return res.status(400).json({ success: false, message: 'Username wajib diisi' });
    }

    const rawPwd = u.password !== undefined && u.password !== null ? String(u.password).trim() : '';
    const isMaskedOrEmpty = !rawPwd || rawPwd === '********' || rawPwd.startsWith('scrypt$');
    const insertPwd = isMaskedOrEmpty ? '123456' : rawPwd;
    const updatePwd = isMaskedOrEmpty ? null : rawPwd;

    await execute(
      `INSERT INTO users (username, password, full_name, role, email, phone, birth_date, gender, department, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         password = COALESCE(?, password),
         full_name = VALUES(full_name),
         role = VALUES(role),
         email = VALUES(email),
         phone = VALUES(phone),
         birth_date = VALUES(birth_date),
         gender = VALUES(gender),
         department = VALUES(department),
         is_active = VALUES(is_active)`,
      [
        u.username,
        insertPwd,
        u.fullName || u.username,
        u.role || 'Superuser',
        u.email || null,
        u.phone || null,
        formatDateSql(u.birthDate),
        u.gender || null,
        u.department || null,
        u.isActive !== false ? 1 : 0,
        updatePwd
      ]
    );

    res.json({ success: true, message: 'User berhasil disimpan' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
}

export async function deleteUser(req, res) {
  try {
    const { username } = req.params;
    if (username === 'superuser') {
      return res.status(400).json({ success: false, message: 'Superuser utama tidak dapat dihapus' });
    }
    await execute('DELETE FROM users WHERE username = ?', [username]);
    res.json({ success: true, message: 'User berhasil dihapus' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
}

const ROLE_PERMISSION_COLUMNS = [
  ['is_system', 'isSystem'],
  ['can_verify_ba_inbound', 'canVerifyBaInbound'],
  ['can_receive_gate_in_speaker_alert', 'canReceiveGateInSpeakerAlert'],
  ['can_input_inbound', 'canInputInbound'],
  ['can_view_pending', 'canViewPending'],
  ['can_edit_active_vehicle', 'canEditActiveVehicle'],
  ['can_edit_active_vehicle_photo', 'canEditActiveVehiclePhoto'],
  ['can_delete_active_vehicle', 'canDeleteActiveVehicle'],
  ['can_view_unloading', 'canViewUnloading'],
  ['can_input_qc_photos', 'canInputQcPhotos'],
  ['can_process_unloading', 'canProcessUnloading'],
  ['can_input_qc_brand_palet', 'canInputQcBrandPalet'],
  ['can_input_admin_pcs_koli', 'canInputAdminPcsKoli'],
  ['can_input_sj_do', 'canInputSjDo'],
  ['can_upload_pdf_sj_do', 'canUploadPdfSjDo'],
  ['can_action_fu_seller', 'canActionFuSeller'],
  ['can_input_sla_reason', 'canInputSlaReason'],
  ['can_export_pdf', 'canExportPdf'],
  ['can_export_csv', 'canExportCsv'],
  ['can_view_monitoring', 'canViewMonitoring'],
  ['can_view_monitor_metrics', 'canViewMonitorMetrics'],
  ['can_view_monitor_sla_antrian', 'canViewMonitorSlaAntrian'],
  ['can_view_monitor_sla_bongkar', 'canViewMonitorSlaBongkar'],
  ['can_view_monitor_sla_armada', 'canViewMonitorSlaArmada'],
  ['can_view_monitor_sla_fu_seller', 'canViewMonitorSlaFuSeller'],
  ['can_view_monitor_pie_chart', 'canViewMonitorPieChart'],
  ['can_view_monitor_bar_chart', 'canViewMonitorBarChart'],
  ['can_view_monitor_ticker', 'canViewMonitorTicker'],
  ['can_view_monitor_table', 'canViewMonitorTable'],
  ['can_delete_inbound_data', 'canDeleteInboundData'],
  ['can_manage_ba_inbound', 'canManageBaInbound'],
  ['can_manage_ba_tolakan', 'canManageBaTolakan'],
  ['can_manage_users', 'canManageUsers'],
  ['can_manage_roles', 'canManageRoles'],
  ['can_manage_cloud_db', 'canManageCloudDb'],
  ['can_force_db_2ways', 'canForceDb2Ways'],
  ['can_manage_master_sku', 'canManageMasterSku'],
  ['can_input_schedule_inbound', 'canInputScheduleInbound'],
  ['can_view_schedule_inbound', 'canViewScheduleInbound'],
  ['can_view_schedule_calendar', 'canViewScheduleCalendar'],
  ['can_view_schedule_table', 'canViewScheduleTable'],
  ['can_edit_schedule_inbound', 'canEditScheduleInbound'],
  ['can_delete_schedule_inbound', 'canDeleteScheduleInbound'],
  ['can_reschedule_inbound', 'canRescheduleInbound'],
  ['can_extended_edit_schedule_inbound', 'canExtendedEditScheduleInbound'],
  ['can_superuser_edit_delete_schedule', 'canSuperuserEditDeleteSchedule'],
  ['can_view_create_po', 'canViewCreatePo'],
  ['can_create_po_manual', 'canCreatePoManual'],
  ['can_bulk_upload_po', 'canBulkUploadPo'],
  ['can_edit_delete_po', 'canEditDeletePo'],
  ['can_download_pdf_po', 'canDownloadPdfPo'],
  ['can_view_feedback_inbound', 'canViewFeedbackInbound'],
  ['can_create_fu_ticket', 'canCreateFuTicket'],
  ['can_reply_feedback_chat', 'canReplyFeedbackChat'],
  ['can_close_fu_ticket', 'canCloseFuTicket'],
  ['can_delete_fu_ticket', 'canDeleteFuTicket']
];

function formatRoleRow(r) {
  const out = { roleName: r.role_name };
  for (const [dbCol, jsKey] of ROLE_PERMISSION_COLUMNS) {
    out[jsKey] = Boolean(r[dbCol]);
  }
  return out;
}

export async function getRoles(req, res) {
  try {
    const rows = await query('SELECT * FROM roles ORDER BY role_name ASC');
    res.json({ success: true, data: rows.map(formatRoleRow) });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
}

export async function saveRole(req, res) {
  try {
    const r = req.body || {};
    const roleName = String(r.roleName || r.name || '').trim();
    if (!roleName) {
      return res.status(400).json({ success: false, message: 'Nama Role wajib diisi' });
    }

    const cols = ['role_name', ...ROLE_PERMISSION_COLUMNS.map(([dbCol]) => dbCol)];
    const placeholders = cols.map(() => '?').join(', ');
    const updateCols = ROLE_PERMISSION_COLUMNS
      .filter(([dbCol]) => dbCol !== 'is_system')
      .map(([dbCol]) => `${dbCol} = VALUES(${dbCol})`)
      .join(', ');

    const params = [
      roleName,
      ...ROLE_PERMISSION_COLUMNS.map(([, jsKey]) => (r[jsKey] ? 1 : 0))
    ];

    await execute(
      `INSERT INTO roles (${cols.join(', ')}) VALUES (${placeholders}) ON DUPLICATE KEY UPDATE ${updateCols}`,
      params
    );

    res.json({ success: true, message: 'Role berhasil disimpan' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
}
