import { supabase } from './supabaseClient.js';
import { APP_IDENTITY, SUPABASE_CONFIG } from './config.js';

const $ = (id) => document.getElementById(id);
let isRegister = false, currentUser = null, profile = null;
let projects = [], expenses = [], docs = [], activeProjectId = null, channel = null;

const rupiah = (n) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(Number(n || 0));

function setMsg(text, type = 'error') {
  const el = $('auth-msg');
  if (!el) return;
  if (!text) { el.textContent = ''; el.className = 'msg hidden'; return; }
  el.textContent = text; el.className = `msg ${type}`; el.classList.remove('hidden');
}

window.addEventListener('error', (e) => setMsg(`Error skrip: ${e.message || 'Gagal memuat modul.'}`, 'error'));
window.addEventListener('unhandledrejection', (e) => setMsg(`Error koneksi/auth: ${e.reason?.message || String(e.reason || 'Promise gagal')}`, 'error'));

async function checkEndpointReachability() {
  const pill = $('conn-status');
  if (!pill) return;
  try {
    const res = await fetch(`${SUPABASE_CONFIG.url}/auth/v1/settings`, { headers: { apikey: SUPABASE_CONFIG.anonKey } });
    pill.textContent = res.ok ? 'Supabase Terhubung' : `Auth HTTP ${res.status}`;
  } catch { pill.textContent = 'Gagal jangkau Supabase'; }
}

$('toggle-password')?.addEventListener('click', () => {
  const i = $('auth-password'), b = $('toggle-password'), show = i.type === 'password';
  i.type = show ? 'text' : 'password'; b.textContent = show ? 'Sembunyi' : 'Lihat';
});

$('toggle-auth-mode').addEventListener('click', () => {
  isRegister = !isRegister;
  $('auth-title').textContent = isRegister ? 'Daftar Akun P2SP 14' : 'Masuk ke Sistem';
  $('auth-submit').textContent = isRegister ? 'Daftar' : 'Masuk';
  $('toggle-auth-mode').textContent = isRegister ? 'Sudah punya akun? Masuk' : 'Belum punya akun? Daftar';
  setMsg('');
});

$('auth-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('auth-email').value.trim(), password = $('auth-password').value;
  if (!email || password.length < 6) return setMsg('Masukkan email valid dan password minimal 6 karakter.', 'error');
  const btn = $('auth-submit'); btn.disabled = true; btn.textContent = 'Memproses...';
  try {
    const res = isRegister
      ? await supabase.auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin + window.location.pathname } })
      : await supabase.auth.signInWithPassword({ email, password });
    if (res.error) return setMsg(res.error.message, 'error');
    if (isRegister && !res.data?.session) setMsg('Akun terdaftar. Cek email untuk konfirmasi lalu masuk.', 'ok');
    else if (res.data?.session) await boot(res.data.session);
  } catch (err) { setMsg(err?.message || 'Gagal autentikasi.', 'error'); }
  finally { btn.disabled = false; btn.textContent = isRegister ? 'Daftar' : 'Masuk'; }
});

$('btn-logout').addEventListener('click', async () => {
  if (channel) { supabase.removeChannel(channel); channel = null; }
  await supabase.auth.signOut();
});

document.querySelectorAll('.tab').forEach((btn) => btn.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
  btn.classList.add('active');
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.add('hidden'));
  $(`tab-${btn.dataset.tab}`).classList.remove('hidden');
}));

$('project-select').addEventListener('change', async (e) => { activeProjectId = e.target.value; await loadProjectData(); });

$('project-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const { error } = await supabase.from('p2sp_projects').insert({
    owner_id: currentUser.id, code: $('proj-code').value.trim(), name: $('proj-name').value.trim(),
    budget: Number($('proj-budget').value || 0), status: $('proj-status').value,
  });
  if (error) return alert(error.message);
  e.target.reset(); await loadProjects();
});

$('expense-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!activeProjectId) return alert('Pilih proyek terlebih dahulu.');
  const { error } = await supabase.from('p2sp_expenses').insert({
    project_id: activeProjectId, created_by: currentUser.id, tx_date: $('exp-date').value,
    category: $('exp-category').value.trim(), description: $('exp-desc').value.trim(), amount: Number($('exp-amount').value || 0),
  });
  if (error) return alert(error.message);
  e.target.reset(); $('exp-date').valueAsDate = new Date(); await loadProjectData();
});

$('doc-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!activeProjectId) return alert('Pilih proyek terlebih dahulu.');
  const file = $('doc-file').files[0]; if (!file) return;
  const path = `${activeProjectId}/${Date.now()}-${file.name.replace(/\s+/g, '_')}`;
  const up = await supabase.storage.from(SUPABASE_CONFIG.storageBucket).upload(path, file);
  if (up.error) return alert(up.error.message);
  const { data: pub } = supabase.storage.from(SUPABASE_CONFIG.storageBucket).getPublicUrl(path);
  const { error } = await supabase.from('p2sp_documentation').insert({
    project_id: activeProjectId, created_by: currentUser.id, title: $('doc-title').value.trim(), photo_url: pub.publicUrl, storage_path: path,
  });
  if (error) return alert(error.message);
  e.target.reset(); await loadProjectData();
});

$('btn-print').addEventListener('click', () => window.print());
$('btn-export-csv').addEventListener('click', () => {
  const rows = [['Tanggal', 'Kategori', 'Uraian', 'Nominal'], ...expenses.map((x) => [x.tx_date, x.category, x.description, x.amount])];
  const csv = rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
  a.download = `laporan-p2sp-14-${activeProjectId || 'all'}.csv`; a.click();
});

async function loadProjects() {
  const { data } = await supabase.from('p2sp_projects').select('*').order('created_at', { ascending: false });
  projects = data || [];
  const sel = $('project-select');
  sel.innerHTML = projects.length ? projects.map((p) => `<option value="${p.id}">${p.code} — ${p.name}</option>`).join('') : '<option value="">Belum ada proyek</option>';
  activeProjectId = projects.length ? (projects.some((p) => p.id === activeProjectId) ? activeProjectId : projects[0].id) : null;
  if (activeProjectId) sel.value = activeProjectId;
  await loadProjectData();
}

async function loadProjectData() {
  if (!activeProjectId) { expenses = []; docs = []; render(); return; }
  const [expRes, docRes] = await Promise.all([
    supabase.from('p2sp_expenses').select('*').eq('project_id', activeProjectId).order('tx_date', { ascending: false }),
    supabase.from('p2sp_documentation').select('*').eq('project_id', activeProjectId).order('created_at', { ascending: false }),
  ]);
  expenses = expRes.data || []; docs = docRes.data || []; render();
}

function render() {
  const proj = projects.find((p) => p.id === activeProjectId);
  const budget = Number(proj?.budget || 0), totalExp = expenses.reduce((s, x) => s + Number(x.amount || 0), 0);
  $('stat-budget').textContent = rupiah(budget); $('stat-expense').textContent = rupiah(totalExp); $('stat-remain').textContent = rupiah(budget - totalExp);
  $('expense-tbody').innerHTML = expenses.length
    ? expenses.map((x) => `<tr><td>${x.tx_date}</td><td>${x.category}</td><td>${x.description}</td><td>${rupiah(x.amount)}</td></tr>`).join('')
    : '<tr><td colspan="4" class="muted">Belum ada pengeluaran.</td></tr>';
  $('doc-gallery').innerHTML = docs.map((d) => `<div class="card"><img class="doc-img" src="${d.photo_url}" alt="${d.title}" /><p><strong>${d.title}</strong></p></div>`).join('');
  $('kop-surat').innerHTML = `<div>${APP_IDENTITY.agencyLine1}</div><div>${APP_IDENTITY.agencyLine2}</div><strong>${APP_IDENTITY.agencyLine3}</strong><div class="muted">${APP_IDENTITY.agencyAddress}</div>`;
  $('report-summary').innerHTML = proj
    ? `<p><strong>Proyek:</strong> ${proj.code} — ${proj.name} (${proj.status})</p><p><strong>Anggaran:</strong> ${rupiah(budget)} | <strong>Terpakai:</strong> ${rupiah(totalExp)} | <strong>Sisa:</strong> ${rupiah(budget - totalExp)}</p>`
    : '<p class="muted">Pilih proyek untuk melihat laporan.</p>';
}

function subscribeRealtime() {
  if (channel) supabase.removeChannel(channel);
  channel = supabase.channel('p2sp-live')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'p2sp_projects' }, loadProjects)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'p2sp_expenses' }, loadProjectData)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'p2sp_documentation' }, loadProjectData)
    .subscribe((status) => { if ($('sync-status')) $('sync-status').textContent = `Realtime: ${status}`; });
}

async function boot(session) {
  currentUser = session?.user || null;
  if (!currentUser) { $('auth-view').classList.remove('hidden'); $('app-view').classList.add('hidden'); return; }
  $('auth-view').classList.add('hidden'); $('app-view').classList.remove('hidden'); $('exp-date').valueAsDate = new Date();
  const { data } = await supabase.from('p2sp_profiles').select('*').eq('id', currentUser.id).maybeSingle();
  profile = data; $('user-badge').textContent = `${currentUser.email} (${profile?.role || 'viewer'})`;
  await loadProjects(); subscribeRealtime();
}

checkEndpointReachability();
const { data: initialData } = await supabase.auth.getSession();
await boot(initialData.session);
supabase.auth.onAuthStateChange((_event, session) => boot(session));
