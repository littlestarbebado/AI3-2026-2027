'use strict';
(function (global) {
  const $ = id => document.getElementById(id);
  let categorias = []; let foto = null; let previewURL; let fotoEmCurso; let revisaoFoto = 0;
  let guardar; let mapa; let marcador; let carregarLeaflet; let rascunho; let candidatas = []; let recusadas = [];
  function mensagem(texto) { $('form-estado').textContent = texto; }
  function categoriaAtual() { return categorias.find(c => c.id === $('categoria').value); }
  function avisoPrecisao() {
    const c = categoriaAtual(); const p = Number($('precisao').value);
    $('aviso-precisao').textContent = c && $('precisao').value && p > c.raio ? `A precisão de ${p} m é pior do que o raio de ${c.raio} m. Podemos confundir problemas próximos. Confirma o local; com rede, ajusta-o no mapa.` : '';
  }
  function definirCategorias(lista) {
    const valor = $('categoria').value; categorias = lista;
    $('categoria').replaceChildren(...lista.map(c => { const o = document.createElement('option'); o.value = c.id; o.textContent = `${c.nome} (raio ${c.raio} m)`; return o; }));
    if (lista.some(c => c.id === valor)) $('categoria').value = valor; avisoPrecisao();
  }
  async function comprimir(ficheiro) {
    const url = URL.createObjectURL(ficheiro);
    try {
      const img = new Image(); img.src = url; await img.decode();
      let escala = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      for (let passo = 0; passo < 9; passo++) {
        canvas.width = Math.max(1, Math.round(img.naturalWidth * escala)); canvas.height = Math.max(1, Math.round(img.naturalHeight * escala));
        const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', Math.max(.45, .85 - passo * .05)));
        if (blob && blob.size <= 300 * 1024) return blob;
        escala *= .78;
      }
      throw new Error('Não foi possível reduzir a fotografia até 300 KB. Escolhe outra imagem.');
    } finally { URL.revokeObjectURL(url); }
  }
  function localizar() {
    if (!navigator.geolocation) { $('gps-estado').textContent = 'GPS indisponível. Preenche as coordenadas.'; return; }
    $('localizar').disabled = true; $('gps-estado').textContent = 'A obter localização…';
    navigator.geolocation.getCurrentPosition(p => {
      $('lat').value = p.coords.latitude; $('lng').value = p.coords.longitude; $('precisao').value = Math.round(p.coords.accuracy);
      $('gps-estado').textContent = `Localização obtida, precisão de ${Math.round(p.coords.accuracy)} m.`;
      $('localizar').disabled = false; avisoPrecisao(); atualizarMarcador();
    }, () => { $('localizar').disabled = false; $('gps-estado').textContent = 'Não foi possível obter o GPS. Autoriza a localização ou preenche as coordenadas.'; }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  }
  function atualizarMarcador() {
    if (!mapa || !$('lat').value || !$('lng').value) return;
    marcador.setLatLng([Number($('lat').value), Number($('lng').value)]); mapa.setView(marcador.getLatLng(), 17);
  }
  async function abrirMapa() {
    if (!navigator.onLine) { $('mapa-estado').textContent = 'Mapa indisponível sem rede. O GPS e as coordenadas continuam disponíveis.'; return; }
    try {
      if (!global.L) {
        if (!carregarLeaflet) carregarLeaflet = new Promise((resolve, reject) => {
          const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'; document.head.append(css);
          const script = document.createElement('script'); script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
          const timer = setTimeout(() => reject(new Error('O mapa demorou demasiado a carregar.')), 5000);
          script.onload = () => { clearTimeout(timer); resolve(); }; script.onerror = () => { clearTimeout(timer); reject(new Error('Não foi possível carregar o mapa.')); }; document.head.append(script);
        }).catch(e => { carregarLeaflet = null; throw e; });
        await carregarLeaflet;
      }
      $('mapa').hidden = false;
      if (!mapa) {
        const ponto = [$('lat').value ? Number($('lat').value) : 40.6566, $('lng').value ? Number($('lng').value) : -7.9125];
        mapa = L.map('mapa').setView(ponto, 16); L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap contributors', maxZoom: 19 }).addTo(mapa);
        marcador = L.marker(ponto, { draggable: true, autoPan: true, title: 'Local da ocorrência' }).addTo(mapa);
        function escolher(p) { $('lat').value = p.lat.toFixed(7); $('lng').value = p.lng.toFixed(7); marcador.setLatLng(p); $('mapa-estado').textContent = 'Ponto ajustado manualmente. Confirma a precisão estimada nas coordenadas.'; }
        mapa.on('click', e => escolher(e.latlng)); marcador.on('dragend', () => escolher(marcador.getLatLng()));
      }
      mapa.invalidateSize(); atualizarMarcador(); $('mapa-estado').textContent = 'Clica no mapa ou arrasta o marcador. Também podes ajustar as coordenadas com o teclado.';
    } catch (e) { $('mapa-estado').textContent = e.message + ' Podes continuar usando as coordenadas.'; }
  }
  async function consultar(dados) {
    const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const q = new URLSearchParams({ categoria: dados.categoria, lat: dados.localizacao.lat, lng: dados.localizacao.lng });
      const r = await fetch('/v1/ocorrencias/semelhantes?' + q, { cache: 'no-store', signal: controller.signal });
      if (!r.ok) throw new Error('Consulta indisponível.');
      const d = await r.json(); return Array.isArray(d.candidatas) ? d.candidatas : [];
    } catch (_) { mensagem('Consulta indisponível. A comunicação será guardada no dispositivo e o servidor verificará semelhantes ao sincronizar.'); return []; }
    finally { clearTimeout(timer); }
  }
  async function concluir(tipo, ocorrenciaId) {
    try {
      await guardar({ tipo, ocorrenciaId, pedido: tipo === 'reforco' ? {} : { ...rascunho.pedido, recusadas: [...recusadas] }, fotografia: tipo === 'ocorrencia' ? rascunho.fotografia : undefined, origem: { ...rascunho.pedido }, fotografiaOrigem: tipo === 'reforco' ? rascunho.fotografia : undefined });
      $('formulario').reset(); foto = null; revisaoFoto++; if (previewURL) URL.revokeObjectURL(previewURL); $('foto-preview').hidden = true; $('foto-info').textContent = 'A imagem será reduzida para JPEG, até 300 KB.'; $('gps-estado').textContent = 'Usa o GPS ou preenche as coordenadas e a precisão estimada.';
      $('candidatas').hidden = true; $('campos').disabled = false; avisoPrecisao(); mensagem('Comunicação guardada neste dispositivo. Será enviada quando for possível.');
    } catch (e) { $('campos').disabled = false; mensagem('Não foi possível guardar: ' + e.message); }
  }
  function mostrarCandidata() {
    if (!candidatas.length) { void concluir('ocorrencia'); return; }
    const c = candidatas[0]; const o = c.ocorrencia; const area = $('candidata-atual'); area.replaceChildren();
    const titulo = document.createElement('h4'); titulo.textContent = o.descricao;
    const detalhe = document.createElement('p'); detalhe.textContent = `${o.categoria} · ${c.distancia} m · ${o.comunicacoes} comunicações`;
    area.append(titulo, detalhe);
    if (o.temFotografia) { const img = document.createElement('img'); img.src = `/v1/ocorrencias/${encodeURIComponent(o.id)}/fotografia`; img.alt = 'Fotografia da ocorrência candidata'; img.className = 'foto-candidata'; area.append(img); }
    const sim = document.createElement('button'); sim.type = 'button'; sim.textContent = 'É esta'; sim.onclick = () => { sim.disabled = true; nao.disabled = true; void concluir('reforco', o.id); };
    const nao = document.createElement('button'); nao.type = 'button'; nao.textContent = 'É outra'; nao.onclick = () => { recusadas.push(o.id); candidatas.shift(); mostrarCandidata(); };
    area.append(sim, nao); $('candidatas').hidden = false; $('candidatas-titulo').focus();
  }
  function iniciar(aoGuardar, lista) {
    guardar = aoGuardar; definirCategorias(lista);
    $('categoria').addEventListener('change', avisoPrecisao); $('precisao').addEventListener('input', avisoPrecisao);
    $('localizar').addEventListener('click', localizar); $('abrir-mapa').addEventListener('click', abrirMapa);
    for (const id of ['lat', 'lng']) $(id).addEventListener('change', atualizarMarcador);
    $('cancelar-candidatas').addEventListener('click', () => { $('candidatas').hidden = true; $('campos').disabled = false; $('descricao').focus(); });
    $('fotografia').addEventListener('change', () => {
      const revisao = ++revisaoFoto; const ficheiro = $('fotografia').files[0]; foto = null;
      if (previewURL) URL.revokeObjectURL(previewURL); $('foto-preview').hidden = true;
      if (!ficheiro) { fotoEmCurso = null; return; }
      $('foto-info').textContent = 'A preparar fotografia…';
      fotoEmCurso = comprimir(ficheiro).then(blob => {
        if (revisao !== revisaoFoto) return;
        foto = blob; previewURL = URL.createObjectURL(blob); $('foto-preview').src = previewURL; $('foto-preview').hidden = false; $('foto-info').textContent = `JPEG preparado: ${Math.ceil(blob.size / 1024)} KB.`;
      }).catch(e => { if (revisao === revisaoFoto) { $('fotografia').value = ''; $('foto-info').textContent = e.message; mensagem('A fotografia não foi adicionada. Escolhe outra antes de guardar, se a quiseres incluir.'); } });
    });
    $('formulario').addEventListener('submit', async e => {
      e.preventDefault(); if (!$('formulario').reportValidity()) return;
      const descricao = $('descricao').value.trim();
      if (descricao.length < 10) { mensagem('Escreve pelo menos 10 caracteres, sem contar espaços no início e no fim.'); return; }
      $('campos').disabled = true;
      try {
        if (fotoEmCurso) await fotoEmCurso;
        rascunho = { pedido: { categoria: $('categoria').value, descricao, localizacao: { lat: Number($('lat').value), lng: Number($('lng').value), precisao: Number($('precisao').value) } }, fotografia: foto };
        recusadas = []; mensagem('A verificar ocorrências semelhantes…'); candidatas = navigator.onLine ? await consultar(rascunho.pedido) : [];
        if (candidatas.length) mostrarCandidata(); else await concluir('ocorrencia');
      } catch (e) { $('campos').disabled = false; mensagem(e.message); }
    });
  }
  global.Formulario = { iniciar, definirCategorias };
})(globalThis);
