// Mock do download do arquivo de midia nos testes de integracao.
// O arquivo nao baixa mais via fetch: servicos/downloads.js usa
// http/https.get amarrado ao IP validado (anti-SSRF/rebinding), entao
// o mock intercepta http.get/https.get do host de teste e devolve o
// corpo em fluxo, igual a rede de verdade. Devolve restaurar().
const http = require('http');
const https = require('https');
const { EventEmitter } = require('events');
const { Readable } = require('stream');

function instalarMockMidiaHttp(opcoes = {}) {
  const host = opcoes.host || '93.184.216.34';
  const buffer = opcoes.buffer || Buffer.concat([Buffer.from('ID3'), Buffer.alloc(100)]);
  const contentType = opcoes.contentType || 'audio/mpeg';
  const originais = { http: http.get, https: https.get };

  function fakeGet(original) {
    return function get(url, opcoesGet, callback) {
      const cb = typeof opcoesGet === 'function' ? opcoesGet : callback;
      let hostname = '';
      try { hostname = new URL(String(url)).hostname; } catch {}
      if (hostname !== host) return original.apply(this, arguments);
      const req = new EventEmitter();
      req.destroy = () => req;
      process.nextTick(() => {
        const res = Readable.from([buffer]);
        res.statusCode = 200;
        res.headers = {
          'content-type': contentType,
          'content-length': String(buffer.length)
        };
        cb(res);
      });
      return req;
    };
  }

  http.get = fakeGet(originais.http);
  https.get = fakeGet(originais.https);
  return function restaurar() {
    http.get = originais.http;
    https.get = originais.https;
  };
}

module.exports = { instalarMockMidiaHttp };
