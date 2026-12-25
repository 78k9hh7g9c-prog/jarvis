// servicos/url-segura.js
// Protecao contra SSRF: so deixa o bot baixar URL publica http/https.
// Bloqueia localhost, IPs privados/loopback/link-local/reservados (IPv4 e
// IPv6, incluindo IPv4 mapeado em IPv6) e nomes que resolvem para rede
// interna. Deve ser reaplicado a cada redirecionamento.

const dns = require('dns').promises; // Resolucao DNS para conferir o destino real
const net = require('net'); // Identifica se o host ja e um IP literal

// Confere se um IPv4 (em octetos) cai em faixa nao publica
function ipv4EhInterno(octetos) {
  const [a, b, c] = octetos;
  if (a === 0) return true; // 0.0.0.0/8 "esta rede"
  if (a === 10) return true; // 10.0.0.0/8 privado
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local (inclui metadata de nuvem)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 privado
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 privado
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 uso especial
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // 224.0.0.0/4 multicast e 240.0.0.0/4 reservado (inclui broadcast)
  return false;
}

// Expande um IPv6 para os 8 grupos de 16 bits (ou null se invalido)
function expandirIpv6(ip) {
  let texto = String(ip || '').toLowerCase().split('%')[0]; // Remove zona (fe80::1%eth0)
  // IPv4 embutido no final (::ffff:127.0.0.1) vira dois grupos hexadecimais
  const v4 = texto.match(/(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const o = v4.slice(1).map(Number);
    if (o.some((n) => n > 255)) return null;
    const hex = ((o[0] << 8) | o[1]).toString(16) + ':' + ((o[2] << 8) | o[3]).toString(16);
    texto = texto.slice(0, v4.index) + hex;
  }
  const partes = texto.split('::');
  if (partes.length > 2) return null;
  const esquerda = partes[0] ? partes[0].split(':') : [];
  const direita = partes.length === 2 && partes[1] ? partes[1].split(':') : [];
  if (partes.length === 1 && esquerda.length !== 8) return null;
  if (esquerda.length + direita.length > 8) return null;
  const zeros = Array(8 - esquerda.length - direita.length).fill('0');
  const grupos = [...esquerda, ...zeros, ...direita].map((g) => parseInt(g || '0', 16));
  if (grupos.some((g) => Number.isNaN(g) || g < 0 || g > 0xffff)) return null;
  return grupos;
}

// Confere se um IP (v4 ou v6) e interno/reservado e nao deve ser acessado
function ipEhInterno(ip) {
  const tipo = net.isIP(String(ip || ''));
  if (tipo === 4) {
    return ipv4EhInterno(String(ip).split('.').map(Number));
  }
  if (tipo === 6) {
    const g = expandirIpv6(ip);
    if (!g) return true; // Nao entendeu o endereco: bloqueia por seguranca
    const tudoZero = g.every((n) => n === 0);
    if (tudoZero) return true; // :: nao especificado
    if (g.slice(0, 7).every((n) => n === 0) && g[7] === 1) return true; // ::1 loopback
    // IPv4 mapeado (::ffff:a.b.c.d) ou compativel (::a.b.c.d): vale a regra do IPv4
    if (g.slice(0, 5).every((n) => n === 0) && (g[5] === 0xffff || g[5] === 0)) {
      return ipv4EhInterno([g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff]);
    }
    if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unico local (privado)
    if ((g[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // 2001:db8::/32 documentacao
    if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true; // 100::/64 descarte
    if (g[0] === 0x0064 && g[1] === 0xff9b) return true; // 64:ff9b::/96 NAT64 (pode embutir IPv4 interno)
    return false;
  }
  return true; // Nem IPv4 nem IPv6: nao e destino valido
}

// Nomes que apontam para a propria maquina/rede local sem precisar de DNS
function hostEhLocal(host) {
  const h = String(host || '').toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.lan') || h.endsWith('.home')) return true;
  if (!h.includes('.') && !net.isIP(h)) return true; // Nome solto de intranet (ex.: "servidor")
  return false;
}

// Valida uma URL para download: esquema, host e IPs resolvidos precisam ser publicos.
// opcoes.resolver(host) pode ser injetado em testes; padrao usa DNS de verdade.
async function validarUrlPublica(link, opcoes = {}) {
  let url;
  try {
    url = new URL(String(link || '').trim());
  } catch {
    return { ok: false, motivo: 'url_invalida' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, motivo: 'protocolo_nao_suportado' };
  }
  if (url.username || url.password) {
    return { ok: false, motivo: 'url_com_credencial' }; // Credencial embutida nao e aceita
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (hostEhLocal(host)) {
    return { ok: false, motivo: 'host_local_bloqueado' };
  }
  if (net.isIP(host)) {
    return ipEhInterno(host)
      ? { ok: false, motivo: 'ip_interno_bloqueado' }
      : { ok: true, url };
  }
  const resolver = typeof opcoes.resolver === 'function'
    ? opcoes.resolver
    : (nome) => dns.lookup(nome, { all: true, verbatim: true });
  let enderecos;
  try {
    enderecos = await resolver(host);
  } catch {
    return { ok: false, motivo: 'dns_falhou' }; // Sem confirmar o destino, nao baixa
  }
  const lista = Array.isArray(enderecos) ? enderecos : [enderecos];
  if (!lista.length) return { ok: false, motivo: 'dns_sem_resposta' };
  const validados = [];
  for (const item of lista) {
    const endereco = typeof item === 'string' ? item : item && item.address;
    if (!endereco || ipEhInterno(endereco)) {
      return { ok: false, motivo: 'dns_para_rede_interna' }; // Qualquer resposta interna bloqueia tudo
    }
    validados.push({ address: endereco, family: net.isIP(endereco) });
  }
  return { ok: true, url, enderecos: validados };
}

// Lookup fixo para http/https: conecta somente nos IPs ja validados, sem
// resolver o nome de novo (fecha a brecha de DNS mudar entre validar e baixar).
// O nome original continua valendo para Host/SNI/certificado.
function criarLookupFixo(enderecos) {
  if (!Array.isArray(enderecos) || !enderecos.length) return undefined;
  return (hostname, opcoes, callback) => {
    if (typeof opcoes === 'function') { callback = opcoes; opcoes = {}; }
    if (opcoes && opcoes.all) return callback(null, enderecos);
    const primeiro = enderecos[0];
    return callback(null, primeiro.address, primeiro.family);
  };
}

module.exports = {
  ipEhInterno,
  hostEhLocal,
  validarUrlPublica,
  criarLookupFixo
};
