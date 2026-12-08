let currentUser, activeChatUser;
let kasirCart = [];
let revenueChartInstance = null;
let dataLaporanGlobal = [];

// ==========================================
// INIT
// ==========================================
(async () => {
  const session = await requireAdmin(); if (!session) return;
  currentUser = session.user;

  const { data: set } = await supabaseClient.from('settings').select('*').eq('id', 1).single();
  if (set) {
    if (document.getElementById('logoUrl')) document.getElementById('logoUrl').value = set.logo_url || '';
    if (document.getElementById('qrisUrl')) document.getElementById('qrisUrl').value = set.qris_image_url || '';
    if (document.getElementById('bankInfo')) document.getElementById('bankInfo').value = set.bank_info || '';
    if (document.getElementById('adminWa')) document.getElementById('adminWa').value = set.admin_wa_number || '';
    if (document.getElementById('alamatToko')) document.getElementById('alamatToko').value = set.alamat_toko || '';
    if (document.getElementById('mapsUrl')) document.getElementById('mapsUrl').value = set.maps_url || '';
  }

  loadOrders();
  loadLayanan();
  loadProduk();
  loadKasirProducts();
  loadNotifications();

  supabaseClient.channel('admin:realtime')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chats' }, payload => {
      if (payload.new.receiver_id === currentUser.id) {
        loadUserList();
        if (activeChatUser === payload.new.sender_id) loadAdminChat(payload.new.sender_id);
      }
    })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications' }, () => {
      loadNotifications();
    })
    .subscribe();
})();

// ==========================================
// EVENT DELEGATION
// ==========================================
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const a = el.dataset.action;
  const d = el.dataset;

  switch (a) {
    case 'cetak-nota':      cetakNota(d.id); break;
    case 'hapus-pesanan':   hapusPesanan(d.id); break;
    case 'verif-accept':    verifikasiPembayaran(d.id, true); break;
    case 'verif-reject':    verifikasiPembayaran(d.id, false); break;
    case 'add-cart':        addToCart(d.id, d.nama, +d.harga, +d.stok); break;
    case 'remove-cart':     removeFromCart(+d.idx); break;
    case 'edit-produk':     editProduk(d.id, d.nama, +d.harga, +d.stok); break;
    case 'hapus-produk':    hapusProduk(d.id); break;
    case 'hapus-layanan':   hapusLayanan(d.id); break;
    case 'load-chat':       loadAdminChat(d.uid); break;
    case 'edit-artikel':    bukaEditArtikel(d.id); break;
    case 'hapus-artikel':   hapusArtikel(d.id); break;
    case 'hapus-iklan':     hapusIklan(d.id); break;
    case 'mark-all-read':   markAllRead(); break;
    case 'hapus-notif':     hapusSemuaNotif(); break;
    case 'hapus-demo':      hapusDataDemo(); break;
    case 'download-csv':    downloadCSV(); break;
    case 'cancel-edit':     document.getElementById('editArtikelContainer').classList.add('hidden'); break;
    case 'del-chat':        hapusSemuaChat(); break;
  }
});

document.addEventListener('change', (e) => {
  const el = e.target.closest('[data-action-change]');
  if (!el) return;
  const a = el.dataset.actionChange;
  const d = el.dataset;

  if (a === 'update-status') updateStatus(d.id, el.value);
  else if (a === 'update-biaya') updateBiaya(d.id, el.value);
  else if (a === 'update-resi') updateResi(d.id, el.value);
  else if (a === 'update-qty') updateQty(+d.idx, el.value);
});

// ==========================================
// TABS
// ==========================================
function showTab(tab) {
  document.querySelectorAll('.main > div').forEach(d => d.classList.add('hidden'));
  const target = document.getElementById('tab-' + tab);
  if (target) target.classList.remove('hidden');
  if (tab === 'chat') loadUserList();
  if (tab === 'kasir') loadKasirProducts();
  if (tab === 'verifikasi') loadVerifikasiList();
  if (tab === 'notifikasi') loadNotifications();
  if (tab === 'laporan') loadLaporan();
  if (tab === 'artikel') loadArtikelAdmin();
  if (tab === 'iklan') loadIklanAdmin();
}

// ==========================================
// ORDERS
// ==========================================
async function loadOrders() {
  const searchTerm = document.getElementById('searchOrder')?.value.toLowerCase() || "";
  const { data, error } = await supabaseClient.from("orders").select("*, order_items(*)").order("created_at", { ascending: false });
  if (error) return console.error(error);

  let totalPendapatan = 0, countPending = 0, countVerif = 0;
  const chartData = {};

  data.forEach(o => {
    const nominal = Number(o.total_amount || o.biaya || 0);
    if (o.payment_status === 'paid') totalPendapatan += nominal;
    if (o.status === 'pending') countPending++;
    if (o.payment_status === 'waiting_verification') countVerif++;
    if (o.payment_status === 'paid') {
      const tgl = o.created_at.split('T')[0];
      chartData[tgl] = (chartData[tgl] || 0) + nominal;
    }
  });

  const chartLabels = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    chartLabels.push(d.toISOString().split('T')[0]);
  }

  if (document.getElementById('statPendapatan')) {
    document.getElementById('statPendapatan').textContent = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(totalPendapatan);
    document.getElementById('statTotal').textContent = data.length;
    document.getElementById('statPending').textContent = countPending;
    document.getElementById('statVerif').textContent = countVerif;
    const badge = document.getElementById('badgeVerif');
    if (countVerif > 0) { badge.textContent = countVerif; badge.classList.remove('hidden'); }
    else badge.classList.add('hidden');
  }

  if (document.getElementById('revenueChart')) {
    if (revenueChartInstance) revenueChartInstance.destroy();
    const ctx = document.getElementById('revenueChart').getContext('2d');
    revenueChartInstance = new Chart(ctx, {
      type: 'line',
      data: {
        labels: chartLabels.map(t => t.split('-').reverse().join('/')),
        datasets: [{
          label: 'Pendapatan (Rp)',
          data: chartLabels.map(tgl => chartData[tgl] || 0),
          borderColor: '#4f46e5',
          backgroundColor: 'rgba(79, 70, 229, 0.1)',
          fill: true,
          tension: 0.4
        }]
      },
      options: { responsive: true, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true } } }
    });
  }

  const filteredData = data.filter(o =>
    (o.nama || "").toLowerCase().includes(searchTerm) ||
    (o.telepon || "").toLowerCase().includes(searchTerm)
  );
  const ordersList = document.getElementById("ordersList");
  if (!ordersList) return;

  if (filteredData.length === 0) {
    ordersList.innerHTML = `<tr><td colspan="7" style="text-align:center;">Pesanan tidak ditemukan.</td></tr>`;
    return;
  }

  const payLabel = { unpaid: 'Belum Bayar', waiting_verification: 'Menunggu Verifikasi', paid: 'Lunas', rejected: 'Ditolak' };
  const payBadge = { unpaid: 'badge-danger', waiting_verification: 'badge-pending', paid: 'badge-done', rejected: 'badge-danger' };

  ordersList.innerHTML = filteredData.map(o => {
    let itemsHtml = '';
    if (o.order_items && o.order_items.length > 0) {
      itemsHtml = `<div style="margin-top:4px; padding:4px 8px; background:#f1f5f9; border-radius:6px; font-size:0.85rem;">
        <strong>Barang:</strong> ${o.order_items.map(i => `${escapeHTML(i.nama_produk)} (x${safeNumber(i.qty)})`).join(', ')}
      </div>`;
    }
    const statusOptions = ['pending', 'progress', 'done', 'cancel']
      .map(s => `<option value="${s}" ${o.status === s ? 'selected' : ''}>${{pending:'Menunggu',progress:'Diproses',done:'Selesai',cancel:'Batal'}[s]}</option>`)
      .join('');

    return `
      <tr>
        <td>
          <strong>${escapeHTML(o.nama) || '-'}</strong><br>
          <small style="color:var(--text-muted);">${escapeHTML(o.telepon) || '-'}</small><br>
          <small style="color:var(--primary); font-weight:600;">Catatan: ${escapeHTML(o.catatan) || '-'}</small><br>
          ${itemsHtml}
        </td>
        <td>${escapeHTML(o.layanan) || '-'}</td>
        <td>
          <select data-action-change="update-status" data-id="${escapeHTML(o.id)}" style="padding:8px; border-radius:8px; border:1px solid var(--border); font-weight:600;">
            ${statusOptions}
          </select>
        </td>
        <td><span class="badge ${payBadge[o.payment_status] || 'badge-danger'}">${payLabel[o.payment_status] || 'Belum Bayar'}</span></td>
        <td>
          <input type="number" value="${safeNumber(o.total_amount || o.biaya)}" data-action-change="update-biaya" data-id="${escapeHTML(o.id)}" style="width:100px; padding:8px; border-radius:8px; border:1px solid var(--border);" placeholder="0">
        </td>
        <td>
          <input type="text" value="${escapeHTML(o.no_resi) || ''}" data-action-change="update-resi" data-id="${escapeHTML(o.id)}" style="width:120px; padding:8px; border-radius:8px; border:1px solid var(--border);" placeholder="Input Resi...">
        </td>
        <td>
          <div style="display:flex; flex-direction:column; gap:4px;">
            <button class="btn btn-outline" style="padding:6px; font-size:0.75rem;" data-action="cetak-nota" data-id="${escapeHTML(o.id)}"><i class="fa-solid fa-print"></i></button>
            <button class="btn btn-danger" style="padding:6px; font-size:0.75rem;" data-action="hapus-pesanan" data-id="${escapeHTML(o.id)}"><i class="fa-solid fa-trash"></i></button>
          </div>
        </td>
      </tr>
    `;
  }).join("");
}

async function updateResi(id, resi) {
  await supabaseClient.from("orders").update({ no_resi: resi }).eq("id", id);
  loadOrders();
}

async function updateBiaya(id, biaya) {
  const num = Number(biaya);
  await supabaseClient.from("orders").update({ biaya: num, total_amount: num }).eq("id", id);
  loadOrders();
}

async function updateStatus(id, status) {
  const { data: order } = await supabaseClient.from('orders').select('*').eq('id', id).single();
  if (!order) return alert("Pesanan tidak ditemukan.");
  if (order.status === status) return;

  await supabaseClient.from("orders").update({ status }).eq("id", id);

  if (status === 'cancel' && order.status !== 'cancel' && !order.stock_returned) {
    const { data: items } = await supabaseClient.from('order_items').select('*').eq('order_id', id);
    if (items && items.length > 0) {
      for (let item of items) {
        const { data: prod } = await supabaseClient.from('products').select('stok').eq('id', item.product_id).single();
        if (prod) await supabaseClient.from('products').update({ stok: (prod.stok || 0) + item.qty }).eq('id', item.product_id);
      }
      await supabaseClient.from('orders').update({ stock_returned: true }).eq('id', id);
      alert("Pesanan dibatalkan. Stok telah dikembalikan!");
    }
  }

  if (status === 'done' && order.stock_returned) {
    const { data: items } = await supabaseClient.from('order_items').select('*').eq('order_id', id);
    if (items && items.length > 0) {
      for (let item of items) {
        const { data: prod } = await supabaseClient.from('products').select('stok').eq('id', item.product_id).single();
        if (prod) {
          let stokBaru = (prod.stok || 0) - item.qty;
          if (stokBaru < 0) stokBaru = 0;
          await supabaseClient.from('products').update({ stok: stokBaru }).eq('id', item.product_id);
        }
      }
      await supabaseClient.from('orders').update({ stock_returned: false }).eq('id', id);
    }
  }
  loadOrders();
}

async function editDiagnosa(id) {
  const kerusakan = prompt("Diagnosa Kerusakan:"); if (kerusakan === null) return;
  const sparepart = prompt("Sparepart Diganti:"); if (sparepart === null) return;
  await supabaseClient.from("orders").update({ kerusakan, sparepart }).eq("id", id);
  loadOrders();
}

async function hapusPesanan(id) {
  if (!confirm("Hapus pesanan ini?")) return;
  await supabaseClient.from("orders").delete().eq("id", id);
  loadOrders();
}

async function hapusDataDemo() {
  if (!confirm("Hapus SEMUA pesanan 'cancel' dan pesanan Demo?")) return;
  try {
    const { error } = await supabaseClient.from('orders').delete().or('status.eq.cancel,catatan.ilike.%Demo%');
    if (error) throw error;
    alert("Data demo dan pesanan batal berhasil dibersihkan!");
    loadOrders(); loadLaporan();
  } catch (err) { alert("Gagal menghapus data: " + err.message); }
}

// ==========================================
// VERIFIKASI PEMBAYARAN
// ==========================================
async function loadVerifikasiList() {
  const { data } = await supabaseClient.from('orders').select('*').eq('payment_status', 'waiting_verification').order('created_at', { ascending: true });
  const list = document.getElementById('verifList');
  if (!list) return;

  if (!data || data.length === 0) {
    list.innerHTML = '<p style="text-align:center; color:var(--text-muted); padding:40px;">Tidak ada pembayaran yang perlu diverifikasi.</p>';
    return;
  }

  list.innerHTML = data.map(o => {
    const proofUrl = sanitizeURL(o.payment_proof_url);
    const proofHtml = proofUrl
      ? `<a href="${escapeHTML(proofUrl)}" target="_blank" rel="noopener noreferrer"><img src="${escapeHTML(proofUrl)}" class="pay-proof-img" onerror="this.style.display='none'"></a>`
      : '<p style="color:var(--danger);">User tidak upload bukti.</p>';

    return `
      <div style="border:1px solid var(--border); border-radius:12px; padding:20px; background:white; display:flex; flex-wrap:wrap; gap:20px;">
        <div style="flex:1; min-width:250px;">
          <h4 style="margin-bottom:8px;">Order #${escapeHTML(o.id.split('-')[0].toUpperCase())}</h4>
          <p style="font-size:0.9rem; margin-bottom:4px;"><strong>Pelanggan:</strong> ${escapeHTML(o.nama)} (${escapeHTML(o.telepon)})</p>
          <p style="font-size:0.9rem; margin-bottom:4px;"><strong>Layanan:</strong> ${escapeHTML(o.layanan)}</p>
          <p style="font-size:0.9rem; margin-bottom:4px;"><strong>Total Tagihan:</strong> Rp ${safeNumber(o.total_amount || o.biaya).toLocaleString('id-ID')}</p>
          <p style="font-size:0.9rem; margin-bottom:12px; color:var(--warning);"><strong>Status:</strong> Menunggu Verifikasi Bukti</p>
          <div style="display:flex; gap:8px; margin-top:16px;">
            <button class="btn btn-primary" style="padding:8px 16px;" data-action="verif-accept" data-id="${escapeHTML(o.id)}"><i class="fa-solid fa-check"></i> Terima (Lunas)</button>
            <button class="btn btn-danger" style="padding:8px 16px;" data-action="verif-reject" data-id="${escapeHTML(o.id)}"><i class="fa-solid fa-xmark"></i> Tolak</button>
          </div>
        </div>
        <div style="width:300px;">
          <p style="font-size:0.85rem; font-weight:600; margin-bottom:6px;">Bukti Transfer:</p>
          ${proofHtml}
        </div>
      </div>
    `;
  }).join('');
}

async function verifikasiPembayaran(orderId, isAccept) {
  if (!isAccept && !confirm("Tolak pembayaran ini? User harus upload ulang.")) return;

  const newStatus = isAccept ? 'paid' : 'rejected';
  const updateData = { payment_status: newStatus, verified_by: currentUser.id };
  if (isAccept) updateData.paid_at = new Date().toISOString();

  const { error } = await supabaseClient.from('orders').update(updateData).eq('id', orderId);
  if (error) return alert("Gagal update: " + error.message);

  if (isAccept) {
    const { data: orderItems } = await supabaseClient.from('order_items').select('*').eq('order_id', orderId);
    if (orderItems && orderItems.length > 0) {
      let berhasilPotong = 0;
      for (let item of orderItems) {
        const { data: prod } = await supabaseClient.from('products').select('stok').eq('id', item.product_id).single();
        if (prod) {
          let stokBaru = Math.max(0, (prod.stok || 0) - item.qty);
          const { error: errStok } = await supabaseClient.from('products').update({ stok: stokBaru }).eq('id', item.product_id);
          if (!errStok) berhasilPotong++;
        }
      }
      if (berhasilPotong > 0) alert(`Stok berhasil dipotong untuk ${berhasilPotong} barang!`);
    }
  }

  const { data: order } = await supabaseClient.from('orders').select('*').eq('id', orderId).single();
  if (!order) { loadVerifikasiList(); loadOrders(); return; }

  if (isAccept && order.payment_proof_url) {
    try {
      const urlParts = order.payment_proof_url.split('/payment-proofs/');
      if (urlParts.length >= 2) {
        const filePath = urlParts[1];
        const { error: deleteErr } = await supabaseClient.storage.from('payment-proofs').remove([filePath]);
        if (!deleteErr) await supabaseClient.from('orders').update({ payment_proof_url: null }).eq('id', orderId);
      }
    } catch (e) { console.error("Error auto-delete gambar:", e); }
  }

  if (order.user_id) {
    const msg = isAccept ? "✅ Pembayaran Anda telah diverifikasi. Pesanan sedang diproses." : "❌ Bukti pembayaran ditolak. Silakan upload ulang.";
    await supabaseClient.from('chats').insert({ sender_id: currentUser.id, receiver_id: order.user_id, pesan: msg });
  }

  loadVerifikasiList(); loadOrders();
}

// ==========================================
// NOTIFIKASI
// ==========================================
async function loadNotifications() {
  const { data } = await supabaseClient.from('notifications').select('*').order('created_at', { ascending: false }).limit(50);
  const list = document.getElementById('notifList');
  const badge = document.getElementById('badgeNotif');
  if (!list) return;

  const unreadCount = (data || []).filter(n => !n.is_read).length;
  if (badge) {
    if (unreadCount > 0) { badge.textContent = unreadCount; badge.classList.remove('hidden'); }
    else badge.classList.add('hidden');
  }

  if (!data || data.length === 0) {
    list.innerHTML = '<p style="text-align:center; color:var(--text-muted); padding:40px;">Belum ada notifikasi.</p>';
    return;
  }

  list.innerHTML = data.map(n => `
    <div class="notif-item ${n.is_read ? '' : 'unread'}">
      <div class="notif-icon" style="background:${n.type === 'new_order' ? '#e0e7ff' : '#dcfce7'}; color:${n.type === 'new_order' ? '#4f46e5' : '#15803d'};">
        <i class="fa-solid ${n.type === 'new_order' ? 'fa-box' : 'fa-money-bill'}"></i>
      </div>
      <div style="flex:1;">
        <strong style="font-size:0.95rem;">${escapeHTML(n.title)}</strong>
        <p style="font-size:0.85rem; color:var(--text-muted); margin-top:2px;">${escapeHTML(n.message)}</p>
        <small style="color:var(--text-muted); font-size:0.75rem;">${new Date(n.created_at).toLocaleString('id-ID')}</small>
      </div>
    </div>
  `).join('');
}

async function markAllRead() {
  if (!confirm("Tandai semua notifikasi sebagai sudah dibaca?")) return;
  await supabaseClient.from('notifications').update({ is_read: true }).eq('is_read', false);
  loadNotifications();
}

async function hapusSemuaNotif() {
  if (!confirm("Hapus SEMUA notifikasi?")) return;
  try {
    await supabaseClient.from('notifications').delete().neq('id', '00000000-0000-0000-0000-000000000000');
    alert("Semua notifikasi berhasil dihapus!"); loadNotifications();
  } catch (err) { alert("Gagal: " + err.message); }
}

// ==========================================
// KASIR
// ==========================================
async function loadKasirProducts() {
  const { data } = await supabaseClient.from('products').select('*').order('nama');
  const list = document.getElementById('kasirProductList');
  if (!list) return;
  if (!data || data.length === 0) { list.innerHTML = '<p>Belum ada produk.</p>'; return; }

  list.innerHTML = data.map(p => {
    const imgUrl = sanitizeURL(p.image_url, 'https://via.placeholder.com/40?text=-');
    return `
      <div style="display:flex; justify-content:space-between; align-items:center; border:1px solid var(--border); padding:12px; border-radius:8px; background:white;">
        <div style="display:flex; align-items:center; gap:12px;">
          <img src="${escapeHTML(imgUrl)}" style="width:40px; height:40px; object-fit:cover; border-radius:6px;" alt="">
          <div>
            <strong>${escapeHTML(p.nama)}</strong><br>
            <small>Rp ${safeNumber(p.harga).toLocaleString('id-ID')} | Stok: ${safeNumber(p.stok)}</small>
          </div>
        </div>
        <button class="btn btn-primary" style="padding:8px 12px;" data-action="add-cart" data-id="${escapeHTML(p.id)}" data-nama="${escapeHTML(p.nama)}" data-harga="${safeNumber(p.harga)}" data-stok="${safeNumber(p.stok)}"><i class="fa-solid fa-cart-plus"></i></button>
      </div>
    `;
  }).join('');
}

function addToCart(id, nama, harga, stokMaks) {
  if (stokMaks <= 0) return alert("Stok produk habis!");
  const existing = kasirCart.find(c => c.id === id);
  if (existing) {
    if (existing.qty + 1 > stokMaks) return alert(`Jumlah melebihi stok (Maks: ${stokMaks})!`);
    existing.qty++;
  } else kasirCart.push({ id, nama, harga, qty: 1, stokMaks });
  renderCart();
}

function renderCart() {
  const cartDiv = document.getElementById('kasirCart');
  if (!cartDiv) return;
  if (kasirCart.length === 0) {
    cartDiv.innerHTML = '<p style="color:var(--text-muted);">Keranjang kosong</p>';
    document.getElementById('kasirTotal').innerText = 'Rp 0';
    return;
  }
  let total = 0;
  cartDiv.innerHTML = kasirCart.map((c, idx) => {
    total += c.harga * c.qty;
    return `
      <div style="display:flex; justify-content:space-between; border-bottom:1px solid #eee; padding:8px 0; align-items:center;">
        <div>${escapeHTML(c.nama)}<br><small>Rp ${c.harga.toLocaleString('id-ID')}</small></div>
        <div style="display:flex; align-items:center; gap:8px;">
          <input type="number" value="${c.qty}" min="1" max="${c.stokMaks}" data-action-change="update-qty" data-idx="${idx}" style="width:55px; padding:4px; text-align:center;">
          <button class="btn btn-danger" style="padding:4px 8px;" data-action="remove-cart" data-idx="${idx}"><i class="fa-solid fa-trash"></i></button>
        </div>
      </div>
    `;
  }).join('');
  document.getElementById('kasirTotal').innerText = 'Rp ' + total.toLocaleString('id-ID');
}

function updateQty(idx, val) {
  const qty = parseInt(val);
  const item = kasirCart[idx];
  if (!item) return;
  if (qty < 1) kasirCart[idx].qty = 1;
  else if (qty > item.stokMaks) { alert(`Maksimal ${item.stokMaks}!`); kasirCart[idx].qty = item.stokMaks; }
  else kasirCart[idx].qty = qty;
  renderCart();
}

function removeFromCart(idx) { kasirCart.splice(idx, 1); renderCart(); }

async function prosesKasir() {
  if (kasirCart.length === 0) return alert("Keranjang kosong!");
  const namaPembeli = prompt("Nama Pembeli:", "Pelanggan Kasir");
  if (namaPembeli === null) return;

  const total = kasirCart.reduce((sum, c) => sum + (c.harga * c.qty), 0);
  const { data: order, error: orderError } = await supabaseClient.from('orders').insert({
    nama: (namaPembeli.trim() || 'Pelanggan Kasir').slice(0, 100),
    layanan: 'Pembelian Sparepart',
    status: 'done', biaya: total, total_amount: total,
    payment_status: 'paid', payment_method: 'cash',
    catatan: 'Transaksi langsung di toko',
    paid_at: new Date().toISOString(),
    stock_returned: false
  }).select().single();

  if (orderError) return alert("Gagal: " + orderError.message);

  const items = kasirCart.map(c => ({ order_id: order.id, product_id: c.id, nama_produk: c.nama, qty: c.qty, harga_satuan: c.harga, subtotal: c.harga * c.qty }));
  const { error: itemError } = await supabaseClient.from('order_items').insert(items);
  if (itemError) {
    await supabaseClient.from('orders').delete().eq('id', order.id);
    return alert("Gagal simpan rincian: " + itemError.message);
  }

  for (let item of kasirCart) {
    const { data: prod } = await supabaseClient.from('products').select('stok').eq('id', item.id).single();
    if (prod) await supabaseClient.from('products').update({ stok: Math.max(0, prod.stok - item.qty) }).eq('id', item.id);
  }

  alert(`Pembayaran Berhasil! Total: Rp ${total.toLocaleString('id-ID')}`);
  kasirCart = []; renderCart(); loadKasirProducts(); loadOrders();
}

// ==========================================
// PRODUK
// ==========================================
async function loadProduk() {
  const { data } = await supabaseClient.from('products').select('*').order('nama');
  const list = document.getElementById('produkList');
  if (!list) return;
  if (!data || data.length === 0) { list.innerHTML = '<p>Belum ada produk.</p>'; return; }

  list.innerHTML = data.map(p => {
    const imgUrl = sanitizeURL(p.image_url, 'https://via.placeholder.com/60?text=No+Image');
    return `
      <div style="display:flex; justify-content:space-between; align-items:center; border:1px solid var(--border); padding:16px; border-radius:12px; background:var(--bg-main); flex-wrap:wrap; gap:12px;">
        <div style="display:flex; align-items:center; gap:16px;">
          <img src="${escapeHTML(imgUrl)}" alt="${escapeHTML(p.nama)}" style="width:60px; height:60px; object-fit:cover; border-radius:8px; border:1px solid var(--border);">
          <span style="font-weight:600;">${escapeHTML(p.nama)} <br> <small style="color:var(--text-muted);">Rp ${safeNumber(p.harga).toLocaleString('id-ID')} | Stok: ${safeNumber(p.stok)}</small></span>
        </div>
        <div style="display:flex; gap:8px;">
          <button class="btn btn-outline" style="padding:6px 12px;" data-action="edit-produk" data-id="${escapeHTML(p.id)}" data-nama="${escapeHTML(p.nama)}" data-harga="${safeNumber(p.harga)}" data-stok="${safeNumber(p.stok)}"><i class="fa-solid fa-pen"></i></button>
          <button class="btn btn-danger" style="padding:6px 12px;" data-action="hapus-produk" data-id="${escapeHTML(p.id)}"><i class="fa-solid fa-trash"></i></button>
        </div>
      </div>
    `;
  }).join("");
}

document.getElementById("formProduk")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = document.getElementById("btnTambahProduk");
  const nama = document.getElementById("newProdukNama").value.trim();
  const harga = Number(document.getElementById("newProdukHarga").value);
  const stok = Number(document.getElementById("newProdukStok").value);
  const fileGambar = document.getElementById("newProdukGambar").files[0];
  if (stok < 0) return alert("Stok tidak boleh minus!");
  if (!nama) return alert("Nama wajib diisi!");

  btn.textContent = "Menyimpan..."; btn.disabled = true;
  let imageUrl = null;
  try {
    if (fileGambar) {
      if (fileGambar.size > 2 * 1024 * 1024) throw new Error("Gambar maksimal 2MB!");
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(fileGambar.type)) throw new Error("Format harus JPG/PNG/WebP");
      const ext = fileGambar.name.split('.').pop().toLowerCase();
      const filePath = `produk_${Date.now()}.${ext}`;
      const { error: upErr } = await supabaseClient.storage.from('product-images').upload(filePath, fileGambar);
      if (upErr) throw upErr;
      const { data: urlData } = supabaseClient.storage.from('product-images').getPublicUrl(filePath);
      imageUrl = urlData.publicUrl;
    }
    const { error } = await supabaseClient.from("products").insert({ nama, harga, stok, image_url: imageUrl });
    if (error) throw error;

    document.getElementById("formProduk").reset();
    loadProduk(); loadKasirProducts();
  } catch (err) { alert("Gagal menambah produk: " + err.message); }
  finally { btn.textContent = "Tambah Produk"; btn.disabled = false; }
});

async function editProduk(id, namaLama, hargaLama, stokLama) {
  const namaBaru = prompt("Edit Nama:", namaLama); if (namaBaru === null) return;
  const hargaBaru = Number(prompt("Edit Harga:", hargaLama));
  const stokBaru = Number(prompt("Edit Stok:", stokLama));
  if (!namaBaru || isNaN(hargaBaru) || isNaN(stokBaru) || stokBaru < 0) return alert("Input tidak valid!");

  const { error } = await supabaseClient.from('products').update({ nama: namaBaru.trim(), harga: hargaBaru, stok: stokBaru }).eq('id', id);
  if (error) return alert("Gagal update: " + error.message);
  loadProduk(); loadKasirProducts();
}

async function hapusProduk(id) {
  if (!confirm("Hapus produk ini?")) return;
  try {
    const { data: produk } = await supabaseClient.from('products').select('image_url').eq('id', id).single();
    if (produk && produk.image_url) {
      const urlParts = produk.image_url.split('/product-images/');
      if (urlParts.length >= 2) await supabaseClient.storage.from('product-images').remove([urlParts[1]]);
    }
    const { error } = await supabaseClient.from('products').delete().eq('id', id);
    if (error) throw error;
    loadProduk(); loadKasirProducts();
  } catch (err) { alert("Gagal: " + err.message); }
}

// ==========================================
// LAYANAN
// ==========================================
async function loadLayanan() {
  const { data } = await supabaseClient.from("services").select("*");
  const list = document.getElementById("layananList");
  if (!list) return;
  if (!data || data.length === 0) { list.innerHTML = `<p>Belum ada layanan.</p>`; return; }
  list.innerHTML = data.map(s => `
    <div style="display:flex; justify-content:space-between; align-items:center; border:1px solid var(--border); padding:16px; border-radius:12px; background:var(--bg-main);">
      <span style="font-weight:600;">${escapeHTML(s.nama)}</span>
      <button class="btn btn-danger" style="padding:6px 12px;" data-action="hapus-layanan" data-id="${escapeHTML(s.id)}">Hapus</button>
    </div>
  `).join("");
}

document.getElementById("formLayanan")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const v = document.getElementById("newLayanan").value.trim();
  if (!v) return;
  await supabaseClient.from("services").insert({ nama: v });
  document.getElementById("newLayanan").value = "";
  loadLayanan();
});

async function hapusLayanan(id) {
  if (confirm("Hapus layanan ini?")) {
    await supabaseClient.from("services").delete().eq("id", id);
    loadLayanan();
  }
}

// ==========================================
// CHAT
// ==========================================
async function loadUserList() {
  const { data } = await supabaseClient.from('chats').select('sender_id, profiles(nama)').eq('receiver_id', currentUser.id);
  const el = document.getElementById('userList');
  if (!el) return;
  if (!data || data.length === 0) { el.innerHTML = `<p style="color:var(--text-muted);">Belum ada chat.</p>`; return; }
  const uniqueUsers = [...new Map(data.map(item => [item.sender_id, item])).values()];
  el.innerHTML = uniqueUsers.map(u => `
    <div style="padding:16px; border-bottom:1px solid var(--border); cursor:pointer; font-weight:600;" data-action="load-chat" data-uid="${escapeHTML(u.sender_id)}">
      ${escapeHTML(u.profiles?.nama) || 'User'}
    </div>
  `).join('');
}

async function loadAdminChat(userId) {
  activeChatUser = userId;
  const { data } = await supabaseClient.from('chats').select('*').or(`and(sender_id.eq.${userId},receiver_id.eq.${currentUser.id}),and(sender_id.eq.${currentUser.id},receiver_id.eq.${userId})`).order('created_at');
  const chatBox = document.getElementById('adminChatBox');
  if (!chatBox) return;
  chatBox.innerHTML = (data || []).map(c => `<div class="chat-msg ${c.sender_id === currentUser.id ? 'chat-me' : 'chat-them'}">${escapeHTML(c.pesan)}</div>`).join('');
  chatBox.scrollTop = chatBox.scrollHeight;
}

document.getElementById('btnAdminSend')?.addEventListener('click', async () => {
  const input = document.getElementById('adminChatInput');
  if (!input.value.trim() || !activeChatUser) return;
  await supabaseClient.from('chats').insert({ sender_id: currentUser.id, receiver_id: activeChatUser, pesan: input.value.trim() });
  input.value = '';
  loadAdminChat(activeChatUser);
});

// ==========================================
// LAPORAN
// ==========================================
async function loadLaporan() {
  const list = document.getElementById('laporanList');
  const elOmzet = document.getElementById('lapOmzet');
  const elLaba = document.getElementById('lapLaba');
  const elBatal = document.getElementById('lapBatal');
  if (!list) return;
  list.innerHTML = '<tr><td colspan="5" style="text-align: center;">Menghitung data...</td></tr>';

  try {
    const { data: orders, error } = await supabaseClient.from('orders').select('*').order('created_at', { ascending: false });
    if (error) throw error;
    if (!orders || orders.length === 0) {
      list.innerHTML = '<tr><td colspan="5" style="text-align: center;">Belum ada data transaksi.</td></tr>';
      elOmzet.textContent = 'Rp 0'; elLaba.textContent = 'Rp 0'; elBatal.textContent = 'Rp 0';
      return;
    }

    let totalOmzet = 0, totalBatal = 0;
    list.innerHTML = orders.map(o => {
      const nominal = Number(o.total_amount || o.biaya || 0);
      if (o.payment_status === 'paid') totalOmzet += nominal;
      else if (o.status === 'cancel' || o.payment_status === 'rejected') totalBatal += nominal;

      return `
        <tr>
          <td>${new Date(o.created_at).toLocaleDateString('id-ID')}</td>
          <td>${escapeHTML(o.nama) || '-'}</td>
          <td>${escapeHTML(o.layanan) || '-'}</td>
          <td>
            <span class="badge ${o.status === 'done' ? 'badge-done' : 'badge-pending'}">${(o.status || '-').toUpperCase()}</span>
            <span class="badge ${o.payment_status === 'paid' ? 'badge-done' : 'badge-danger'}">${(o.payment_status || 'unpaid').toUpperCase()}</span>
          </td>
          <td style="text-align: right; font-weight: 600;">${nominal.toLocaleString('id-ID')}</td>
        </tr>
      `;
    }).join('');

    const labaBersih = totalOmzet - (totalOmzet * 0.70);
    const fmt = (n) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n);
    elOmzet.textContent = fmt(totalOmzet);
    elLaba.textContent = fmt(labaBersih);
    elBatal.textContent = fmt(totalBatal);
    dataLaporanGlobal = orders;
  } catch (err) {
    list.innerHTML = '<tr><td colspan="5" style="text-align: center; color: red;">Gagal memuat laporan.</td></tr>';
  }
}

function downloadCSV() {
  if (dataLaporanGlobal.length === 0) return alert("Tidak ada data.");
  try {
    let csvContent = "Tanggal,Nama Pelanggan,Layanan,Status Kerja,Status Pembayaran,Nominal (Rp)\n";
    dataLaporanGlobal.forEach(o => {
      const nominal = Number(o.total_amount || o.biaya || 0);
      const tgl = new Date(o.created_at).toLocaleDateString('id-ID');
      const nama = (o.nama || '-').replace(/,/g, '');
      const layanan = (o.layanan || '-').replace(/,/g, '');
      csvContent += `${tgl},${nama},${layanan},${o.status},${o.payment_status || 'unpaid'},${nominal}\n`;
    });
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `Laporan_${new Date().toISOString().split('T')[0]}.csv`;
    document.body.appendChild(link); link.click(); document.body.removeChild(link);
  } catch (err) { alert("Gagal: " + err.message); }
}

// ==========================================
// SETTINGS
// ==========================================
document.getElementById("btnSaveLogo")?.addEventListener("click", async () => {
  const logoUrl = sanitizeURL(document.getElementById("logoUrl").value);
  await supabaseClient.from("settings").update({ logo_url: logoUrl }).eq("id", 1);
  alert("Logo Disimpan!"); loadLogo();
});

document.getElementById("btnSavePaymentSettings")?.addEventListener("click", async () => {
  const qris = sanitizeURL(document.getElementById("qrisUrl").value);
  const bank = document.getElementById("bankInfo").value;
  const wa = document.getElementById("adminWa").value;
  await supabaseClient.from("settings").update({ qris_image_url: qris, bank_info: bank, admin_wa_number: wa }).eq("id", 1);
  alert("Pengaturan Pembayaran Disimpan!");
});

document.getElementById("btnSaveAlamat")?.addEventListener("click", async () => {
  const alamat = document.getElementById("alamatToko").value;
  const maps = sanitizeURL(document.getElementById("mapsUrl").value);
  const { error } = await supabaseClient.from("settings").update({ alamat_toko: alamat, maps_url: maps }).eq("id", 1);
  if (error) alert("Gagal: " + error.message);
  else alert("Alamat dan Peta berhasil disimpan!");
});

// ==========================================
// ARTIKEL
// ==========================================
async function loadArtikelAdmin() {
  const list = document.getElementById('artikelListAdmin');
  if (!list) return;
  const { data } = await supabaseClient.from('articles').select('*').order('created_at', { ascending: false });
  if (!data || data.length === 0) { list.innerHTML = '<p>Belum ada artikel.</p>'; return; }

  list.innerHTML = data.map(a => {
    const img = sanitizeURL(a.image_url, 'https://via.placeholder.com/60?text=No+Image');
    return `
      <div style="display:flex; justify-content:space-between; align-items:center; border:1px solid var(--border); padding:16px; border-radius:12px; background:var(--bg-main); flex-wrap:wrap; gap:12px;">
        <div style="display:flex; align-items:center; gap:16px;">
          <img src="${escapeHTML(img)}" style="width:60px; height:60px; object-fit:cover; border-radius:8px;" alt="">
          <div>
            <strong>${escapeHTML(a.title)}</strong><br>
            <small style="color:var(--text-muted);">${escapeHTML(a.category || 'Tips')} • ${new Date(a.created_at).toLocaleDateString('id-ID')}</small>
          </div>
        </div>
        <div style="display:flex; gap:8px;">
          <button class="btn btn-outline" style="padding:6px 12px;" data-action="edit-artikel" data-id="${escapeHTML(a.id)}"><i class="fa-solid fa-pen"></i> Edit</button>
          <button class="btn btn-danger" style="padding:6px 12px;" data-action="hapus-artikel" data-id="${escapeHTML(a.id)}"><i class="fa-solid fa-trash"></i></button>
        </div>
      </div>
    `;
  }).join('');
}

document.getElementById("formArtikel")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = document.getElementById("btnTambahArtikel");
  const title = document.getElementById("artTitle").value.trim();
  let content = typeof quill !== 'undefined' ? quill.root.innerHTML : document.getElementById("artContent").value;
  if (content === '<p><br></p>') content = '';
  const category = document.getElementById("artCategory")?.value || 'Tips';
  const author = document.getElementById("artAuthor")?.value.trim() || 'Admin';
  const file = document.getElementById("artImage").files[0];

  if (!title || !content) { alert("Judul dan isi artikel wajib diisi!"); return; }

  btn.textContent = "Mengunggah..."; btn.disabled = true;
  let imageUrl = null;
  try {
    if (file) {
      if (file.size > 3 * 1024 * 1024) throw new Error("Maksimal 3MB!");
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error("Format harus JPG/PNG/WebP");
      const ext = file.name.split('.').pop().toLowerCase();
      const filePath = `artikel_${Date.now()}.${ext}`;
      const { error: upErr } = await supabaseClient.storage.from('product-images').upload(filePath, file);
      if (upErr) throw upErr;
      const { data: urlData } = supabaseClient.storage.from('product-images').getPublicUrl(filePath);
      imageUrl = urlData.publicUrl;
    }
    const { error } = await supabaseClient.from('articles').insert({ title, content, image_url: imageUrl, category, author });
    if (error) throw error;

    document.getElementById("formArtikel").reset();
    if (typeof quill !== 'undefined') quill.setText('');
    loadArtikelAdmin();
    alert("Artikel berhasil dipublish!");
  } catch (err) { alert("Gagal: " + err.message); }
  finally { btn.textContent = "Publish Artikel"; btn.disabled = false; }
});

async function hapusArtikel(id) {
  if (!confirm("Hapus artikel ini?")) return;
  await supabaseClient.from('articles').delete().eq('id', id);
  loadArtikelAdmin();
}

async function bukaEditArtikel(id) {
  try {
    const { data: a, error } = await supabaseClient.from('articles').select('*').eq('id', id).single();
    if (error) throw error;
    document.getElementById('editArtikelContainer').classList.remove('hidden');
    document.getElementById('editArtId').value = a.id;
    document.getElementById('editArtTitle').value = a.title || '';
    document.getElementById('editArtCategory').value = a.category || 'Tips';
    document.getElementById('editArtAuthor').value = a.author || 'Admin';
    if (typeof quillEdit !== 'undefined') quillEdit.root.innerHTML = a.content || '';
    document.getElementById('editArtikelContainer').scrollIntoView({ behavior: 'smooth' });
  } catch (err) { alert("Gagal: " + err.message); }
}

document.getElementById("formEditArtikel")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = document.getElementById("btnUpdateArtikel");
  const id = document.getElementById("editArtId").value;
  const title = document.getElementById("editArtTitle").value.trim();
  let content = typeof quillEdit !== 'undefined' ? quillEdit.root.innerHTML : document.getElementById("editArtContent").value;
  if (content === '<p><br></p>') content = '';
  const category = document.getElementById("editArtCategory").value;
  const author = document.getElementById("editArtAuthor").value.trim() || 'Admin';
  const file = document.getElementById("editArtImage").files[0];

  if (!title || !content) { alert("Judul dan isi artikel wajib diisi!"); return; }

  btn.textContent = "Menyimpan..."; btn.disabled = true;
  try {
    let updateData = { title, content, category, author };
    if (file) {
      if (file.size > 3 * 1024 * 1024) throw new Error("Maksimal 3MB!");
      const ext = file.name.split('.').pop().toLowerCase();
      const filePath = `artikel_${Date.now()}.${ext}`;
      const { error: upErr } = await supabaseClient.storage.from('product-images').upload(filePath, file);
      if (upErr) throw upErr;
      const { data: urlData } = supabaseClient.storage.from('product-images').getPublicUrl(filePath);
      updateData.image_url = urlData.publicUrl;
    }
    const { error } = await supabaseClient.from('articles').update(updateData).eq('id', id);
    if (error) throw error;
    alert("Artikel berhasil diperbarui!");
    document.getElementById("formEditArtikel").reset();
    document.getElementById('editArtikelContainer').classList.add('hidden');
    loadArtikelAdmin();
  } catch (err) { alert("Gagal: " + err.message); }
  finally { btn.textContent = "Simpan Perubahan"; btn.disabled = false; }
});

// ==========================================
// IKLAN
// ==========================================
async function loadIklanAdmin() {
  const list = document.getElementById('iklanListAdmin');
  if (!list) return;
  const { data } = await supabaseClient.from('ads').select('*').order('created_at', { ascending: false });
  if (!data || data.length === 0) { list.innerHTML = '<p>Belum ada iklan.</p>'; return; }

  list.innerHTML = data.map(a => {
    const img = sanitizeURL(a.image_url);
    const link = sanitizeURL(a.link_url, '#');
    return `
      <div style="display:flex; justify-content:space-between; align-items:center; border:1px solid var(--border); padding:16px; border-radius:12px; background:var(--bg-main); flex-wrap:wrap; gap:12px;">
        <div style="display:flex; align-items:center; gap:16px;">
          <img src="${escapeHTML(img)}" style="width:120px; height:60px; object-fit:cover; border-radius:8px;" alt="">
          <div>
            <strong>${escapeHTML(a.title)}</strong><br>
            <small style="color:var(--text-muted);">${escapeHTML(link)}</small>
          </div>
        </div>
        <button class="btn btn-danger" style="padding:6px 12px;" data-action="hapus-iklan" data-id="${escapeHTML(a.id)}"><i class="fa-solid fa-trash"></i></button>
      </div>
    `;
  }).join('');
}

document.getElementById("formIklan")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = document.getElementById("btnTambahIklan");
  const title = document.getElementById("adsTitle").value.trim();
  const link_url = sanitizeURL(document.getElementById("adsLink").value);
  const file = document.getElementById("adsImage").files[0];
  if (!file) return alert("Pilih gambar iklan!");
  if (!link_url) return alert("Link iklan tidak valid!");
  btn.textContent = "Mengunggah..."; btn.disabled = true;

  try {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error("Format harus JPG/PNG/WebP");
    const ext = file.name.split('.').pop().toLowerCase();
    const filePath = `iklan_${Date.now()}.${ext}`;
    const { error: upErr } = await supabaseClient.storage.from('product-images').upload(filePath, file);
    if (upErr) throw upErr;
    const { data: urlData } = supabaseClient.storage.from('product-images').getPublicUrl(filePath);
    const { error } = await supabaseClient.from('ads').insert({ title, link_url, image_url: urlData.publicUrl, is_active: true });
    if (error) throw error;
    document.getElementById("formIklan").reset();
    loadIklanAdmin();
    alert("Iklan berhasil!");
  } catch (err) { alert("Gagal: " + err.message); }
  finally { btn.textContent = "Tambah Banner Iklan"; btn.disabled = false; }
});

async function hapusIklan(id) {
  if (!confirm("Hapus iklan ini?")) return;
  await supabaseClient.from('ads').delete().eq('id', id);
  loadIklanAdmin();
}

// ==========================================
// CETAK NOTA
// ==========================================
async function cetakNota(orderId) {
  const { data: order } = await supabaseClient.from('orders').select('*').eq('id', orderId).single();
  if (!order) return alert("Gagal mengambil nota.");
  const { data: items } = await supabaseClient.from('order_items').select('*').eq('order_id', orderId);
  const tgl = new Date(order.created_at).toLocaleDateString('id-ID', { year: 'numeric', month: 'long', day: 'numeric' });
  const totalNominal = order.total_amount || order.biaya || 0;
  const biaya = totalNominal ? new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR' }).format(totalNominal) : 'Rp 0';

  let itemsHtml = '';
  if (items && items.length > 0) {
    itemsHtml = `<div class="line"></div><div class="desc"><strong>Rincian Barang:</strong></div>
      ${items.map(i => `<div class="row"><span>${escapeHTML(i.nama_produk)} x${i.qty}</span><span>Rp ${(i.subtotal).toLocaleString('id-ID')}</span></div>`).join('')}`;
  }

  const w = window.open('', '_blank');
  w.document.write(`<html><head><title>Nota - ${escapeHTML(order.nama)}</title>
    <style>
      body { font-family: 'Courier New', monospace; padding: 20px; color: #000; }
      .nota { max-width: 400px; margin: 0 auto; border: 2px dashed #000; padding: 20px; }
      .header { text-align: center; margin-bottom: 20px; }
      .line { border-top: 1px dashed #000; margin: 10px 0; }
      .row { display: flex; justify-content: space-between; margin: 5px 0; font-size: 13px; }
      .desc { font-size: 13px; margin: 4px 0; }
      .total { font-size: 18px; font-weight: bold; margin-top: 15px; }
      .footer { text-align: center; font-size: 12px; margin-top: 20px; }
      @media print { body { padding: 0; } .no-print { display: none; } }
    </style></head><body>
    <div class="nota">
      <div class="header"><h2 style="margin:0;">MALIK SERVICE</h2>
      <p style="margin:5px 0; font-size:12px;">Semarang, Jawa Tengah<br>Telp: 0857-1308-7659</p></div>
      <div class="line"></div>
      <div class="row"><span>No. Nota</span><span>#${escapeHTML(order.id.split('-')[0].toUpperCase())}</span></div>
      <div class="row"><span>Tanggal</span><span>${tgl}</span></div>
      <div class="row"><span>Pelanggan</span><span>${escapeHTML(order.nama)}</span></div>
      <div class="line"></div>
      <div class="desc"><strong>Layanan:</strong> ${escapeHTML(order.layanan)}</div>
      ${order.catatan ? `<div class="desc"><strong>Catatan:</strong> ${escapeHTML(order.catatan)}</div>` : ''}
      ${itemsHtml}
      <div class="line"></div>
      <div class="row total"><span>TOTAL</span><span>${biaya}</span></div>
      <div class="line"></div>
      <div class="footer">
        <p>Status Kerja: <strong>${(order.status || '-').toUpperCase()}</strong></p>
        <p>Pembayaran: <strong>${(order.payment_status || 'unpaid').toUpperCase()}</strong></p>
        <p>Terima kasih telah menggunakan layanan kami.</p>
      </div>
    </div>
    <div style="text-align:center; margin-top:20px;" class="no-print">
      <button onclick="window.print()" style="padding:10px 20px; cursor:pointer; background:#4f46e5; color:#fff; border:none; border-radius:8px;">Print / Save as PDF</button>
    </div>
    </body></html>`);
  w.document.close();
}