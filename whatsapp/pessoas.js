// whatsapp/pessoas.js
// Identidade de exibicao e mencoes: JID/LID cru nunca vira nome no prompt,
// na memoria ou na resposta. Pessoa tem nome de exibicao; marcar de verdade
// e texto com @<numero do JID> + mentions:[jid] no sendMessage (Baileys 7
// copia mentions para contextInfo.mentionedJid, aceita PN ou LID).

function digitos(valor) {
  return String(valor || '').replace(/\D/g, '');
}

// Parte numerica de um JID/LID, sem dominio nem sufixo de dispositivo.
function numeroDoJid(jid) {
  return digitos(String(jid || '').split('@')[0].split(':')[0]);
}

function ehJidTelefone(jid) {
  return String(jid || '').endsWith('@s.whatsapp.net');
}

function ehLid(jid) {
  return String(jid || '').endsWith('@lid');
}

// JID limpo (sem dispositivo), ou '' se nao parecer JID de pessoa.
function normalizarJid(jid) {
  const s = String(jid || '').trim();
  const m = s.match(/^(\d+)(?::\d+)?@(s\.whatsapp\.net|lid)$/);
  return m ? m[1] + '@' + m[2] : '';
}

// Nome seguro para exibir: sem @, sem digitos longos, sem quebra de linha.
function limparNome(nome) {
  const limpo = String(nome || '')
    .replace(/@\d{7,}/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  if (!limpo || /^\d+$/.test(limpo)) return '';
  return limpo;
}

// Cache de identidade da sessao: numero (PN ou LID) -> { jids, nome }.
// Quem ja falou (pushName) fica associado aos DOIS formatos; depois, ser
// marcado so pelo LID (ou so pelo telefone) encontra o mesmo nome. Sem
// isto, o nome guardado sob um formato nao casava com a marcacao no outro
// e a pessoa virava "@participante" (bug visto ao vivo).
const cacheIdentidade = new Map();

function registrarIdentidade(jids, nome) {
  const limpos = [...new Set((jids || []).map(normalizarJid).filter(Boolean))];
  if (!limpos.length) return null;
  // Funde registros que a ponte PN<->LID acabou de ligar (um pode ter o
  // nome e o outro nao).
  const achados = [...new Set(limpos
    .map((j) => cacheIdentidade.get(numeroDoJid(j))).filter(Boolean))];
  let registro = achados.find((r) => r.nome) || achados[0] || null;
  if (!registro) registro = { jids: new Set(), nome: '' };
  for (const outro of achados) {
    if (outro === registro) continue;
    for (const j of outro.jids) registro.jids.add(j);
    if (!registro.nome && outro.nome) registro.nome = outro.nome;
  }
  for (const j of limpos) registro.jids.add(j);
  const nomeLimpo = limparNome(nome);
  if (nomeLimpo && (!registro.nome || registro.nome === 'participante')) registro.nome = nomeLimpo;
  for (const j of registro.jids) cacheIdentidade.set(numeroDoJid(j), registro);
  return registro;
}

function identidadeConhecida(jids) {
  let semNome = null;
  for (const j of jids || []) {
    const registro = cacheIdentidade.get(numeroDoJid(j));
    if (registro && registro.nome) return registro;
    if (registro && !semNome) semNome = registro;
  }
  return semNome;
}

// Monta a lista de pessoas conhecidas da conversa a partir de entradas
// { jids: [...], nome }. Junta entradas que compartilham um JID (a mesma
// pessoa em forma PN e LID vira uma so) e prefere o nome de exibicao real.
function montarPessoas(entradas) {
  const pessoas = [];
  for (const entrada of entradas || []) {
    if (!entrada) continue;
    const jids = [...new Set((entrada.jids || []).map(normalizarJid).filter(Boolean))];
    if (!jids.length) continue;
    const nome = limparNome(entrada.nome);
    let pessoa = pessoas.find((p) => p.jids.some((j) => jids.includes(j)));
    if (!pessoa) {
      pessoa = { jids: [], nome: '' };
      pessoas.push(pessoa);
    }
    for (const j of jids) if (!pessoa.jids.includes(j)) pessoa.jids.push(j);
    if (nome && (!pessoa.nome || pessoa.nome === 'participante')) pessoa.nome = nome;
    // Ponte PN<->LID: nome/JIDs ja vistos sob o outro formato entram junto.
    const conhecida = identidadeConhecida(pessoa.jids);
    if (conhecida) {
      for (const j of conhecida.jids) if (!pessoa.jids.includes(j)) pessoa.jids.push(j);
      if (conhecida.nome && (!pessoa.nome || pessoa.nome === 'participante')) pessoa.nome = conhecida.nome;
    }
    registrarIdentidade(pessoa.jids, pessoa.nome);
  }
  for (const p of pessoas) {
    if (!p.nome) p.nome = 'participante';
    // Telefone primeiro: e o JID preferido para mencionar.
    p.jids.sort((a, b) => Number(ehJidTelefone(b)) - Number(ehJidTelefone(a)));
    p.jidPreferido = p.jids[0];
  }
  return pessoas;
}

function acharPorNumero(pessoas, numero) {
  const n = digitos(numero);
  if (!n) return null;
  return (pessoas || []).find((p) => p.jids.some((j) => numeroDoJid(j) === n)) || null;
}

function acharPorNome(pessoas, nome) {
  const alvo = limparNome(nome).toLowerCase();
  if (!alvo) return null;
  const exatas = (pessoas || []).filter((p) => p.nome.toLowerCase() === alvo);
  if (exatas.length === 1) return exatas[0];
  const primeiroNome = (pessoas || []).filter(
    (p) => p.nome.toLowerCase().split(' ')[0] === alvo
  );
  return primeiroNome.length === 1 ? primeiroNome[0] : null;
}

// Texto que vai para o LLM/memoria: "@<lid>" de pessoa conhecida vira
// "@Nome"; "@<digitos longos>" desconhecido sai, nunca fica cru.
function sanitizarTextoParaLeitura(texto, pessoas) {
  let t = String(texto || '');
  t = t.replace(/@(\d{7,})/g, (inteiro, numero) => {
    const pessoa = acharPorNumero(pessoas, numero);
    return pessoa ? '@' + pessoa.nome : '';
  });
  return t.replace(/[ \t]{2,}/g, ' ').replace(/ ([,.!?;:])/g, '$1').trim();
}

// IDs de um participante do groupMetadata (Baileys 7: id, lid e
// phoneNumber; versoes variam, entao le todos os campos plausiveis).
function idsDoParticipante(participante) {
  if (!participante) return [];
  return [...new Set([participante.id, participante.lid, participante.phoneNumber]
    .map(normalizarJid).filter(Boolean))];
}

function nomeDoParticipante(participante) {
  if (!participante) return '';
  return limparNome(participante.notify || participante.name || participante.pushName || '');
}

// Compara os mencionados (mentionedJid da mensagem) com os participantes
// do grupo: o mesmo participante casa por telefone OU LID, os dois IDs
// entram na pessoa e o nome conhecido sob qualquer formato e aproveitado.
async function enriquecerComParticipantesGrupo(sock, dados) {
  if (!dados || !dados.ehGrupo || !dados.chatId || !Array.isArray(dados.pessoas)) return dados;
  if (!sock || typeof sock.groupMetadata !== 'function') return dados;
  const precisa = dados.pessoas.some((p) => !p.nome || p.nome === 'participante' || p.jids.length < 2);
  if (!precisa) return dados;
  let participantes = [];
  try {
    const meta = await comTimeout(sock.groupMetadata(dados.chatId), 1500);
    participantes = (meta && meta.participants) || [];
  } catch { return dados; }
  for (const participante of participantes) {
    const ids = idsDoParticipante(participante);
    if (!ids.length) continue;
    const pessoa = dados.pessoas.find((p) => p.jids.some((j) => ids.includes(j)));
    const conhecida = identidadeConhecida(ids);
    const nome = nomeDoParticipante(participante) || (conhecida && conhecida.nome) || '';
    registrarIdentidade(ids, nome);
    if (!pessoa) continue;
    for (const j of ids) if (!pessoa.jids.includes(j)) pessoa.jids.push(j);
    if (nome && (!pessoa.nome || pessoa.nome === 'participante')) pessoa.nome = nome;
    pessoa.jids.sort((a, b) => Number(ehJidTelefone(b)) - Number(ehJidTelefone(a)));
    pessoa.jidPreferido = pessoa.jids[0];
    registrarIdentidade(pessoa.jids, pessoa.nome);
  }
  return dados;
}

function comTimeout(promessa, ms) {
  return Promise.race([
    Promise.resolve(promessa),
    new Promise((resolve) => setTimeout(() => resolve(null), ms))
  ]);
}

// Resolve o melhor JID para mencionar: telefone conhecido > participantAlt
// (ja vem em pessoa.jids) > cache lidMapping do Baileys > groupMetadata >
// o proprio LID. Tudo best-effort com timeout curto; falhar nao quebra envio.
async function resolverJidMencao(sock, pessoa, dados) {
  if (!pessoa || !pessoa.jids || !pessoa.jids.length) return '';
  const telefone = pessoa.jids.find(ehJidTelefone);
  if (telefone) return telefone;
  const lid = pessoa.jids.find(ehLid) || pessoa.jids[0];

  try {
    const lidMapping = sock && sock.signalRepository && sock.signalRepository.lidMapping;
    if (lidMapping && typeof lidMapping.getPNForLID === 'function') {
      const pn = await comTimeout(lidMapping.getPNForLID(lid), 1500);
      const limpo = normalizarJid(typeof pn === 'string' ? pn : pn && (pn.pn || pn.jid));
      if (ehJidTelefone(limpo)) return limpo;
    }
  } catch {}

  try {
    if (dados && dados.ehGrupo && dados.chatId && sock && typeof sock.groupMetadata === 'function') {
      const meta = await comTimeout(sock.groupMetadata(dados.chatId), 1500);
      const participantes = (meta && meta.participants) || [];
      const achado = participantes.find((p) =>
        idsDoParticipante(p).some((id) => pessoa.jids.includes(id)));
      if (achado) {
        for (const j of idsDoParticipante(achado)) {
          if (!pessoa.jids.includes(j)) pessoa.jids.push(j);
        }
        const nome = nomeDoParticipante(achado);
        if (nome && (!pessoa.nome || pessoa.nome === 'participante')) pessoa.nome = nome;
        registrarIdentidade(pessoa.jids, pessoa.nome);
        const pn = pessoa.jids.find(ehJidTelefone);
        if (pn) return pn;
      }
    }
  } catch {}

  return lid; // Marcar com o LID mesmo: o WhatsApp mostra o nome da pessoa.
}

// Prepara texto de saida: converte "@Nome" e "@<digitos>" de pessoa
// conhecida em mencao de verdade; digito longo desconhecido nunca sai cru.
// Retorna { texto, mentions } pronto para sock.sendMessage.
async function prepararTextoComMencoes(sock, texto, dados) {
  const pessoas = (dados && dados.pessoas) || [];
  let t = String(texto || '');

  // Quem deve ser marcado: quem o texto cita por @Nome ou @<digitos>.
  const paraMarcar = new Map(); // pessoa -> true
  t = t.replace(/@(\d{7,})/g, (inteiro, numero) => {
    const pessoa = acharPorNumero(pessoas, numero);
    if (!pessoa) return ''; // Desconhecido: remove, nao cuspe identificador
    paraMarcar.set(pessoa, true);
    return '@@MARCAR:' + pessoas.indexOf(pessoa) + '@@';
  });
  // "@Nome" (nome completo ou primeiro nome unico) tambem vira mencao.
  const nomesOrdenados = [...pessoas]
    .filter((p) => p.nome && p.nome !== 'participante')
    .sort((a, b) => b.nome.length - a.nome.length);
  for (const pessoa of nomesOrdenados) {
    const escapado = pessoa.nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp('@' + escapado + '(?![\\p{L}\\p{N}])', 'giu');
    if (re.test(t)) {
      paraMarcar.set(pessoa, true);
      t = t.replace(re, '@@MARCAR:' + pessoas.indexOf(pessoa) + '@@');
    }
  }
  for (const pessoa of nomesOrdenados) {
    const primeiro = pessoa.nome.split(' ')[0];
    if (!primeiro || primeiro === pessoa.nome) continue;
    const unicos = nomesOrdenados.filter((p) => p.nome.split(' ')[0].toLowerCase() === primeiro.toLowerCase());
    if (unicos.length !== 1) continue;
    const escapado = primeiro.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp('@' + escapado + '(?![\\p{L}\\p{N}])', 'giu');
    if (re.test(t)) {
      paraMarcar.set(pessoa, true);
      t = t.replace(re, '@@MARCAR:' + pessoas.indexOf(pessoa) + '@@');
    }
  }

  // "@participante" ou nome generico do LLM havendo pessoa marcada na
  // mensagem original: marca essa pessoa de verdade (mesmo sem nome
  // resolvido, mentions carrega o JID). Sem marcado, sai o "@" generico:
  // "@participante" nunca aparece na saida.
  const mencionados = ((dados && dados.mencionados) || [])
    .map((j) => acharPorNumero(pessoas, numeroDoJid(j)))
    .filter(Boolean);
  let indiceGenerico = 0;
  t = t.replace(/@(participante|pessoa|alguem|alguém|ele|ela)\b/giu, () => {
    while (indiceGenerico < mencionados.length && paraMarcar.has(mencionados[indiceGenerico])) indiceGenerico++;
    const pessoa = mencionados[indiceGenerico++];
    if (!pessoa) return 'participante';
    paraMarcar.set(pessoa, true);
    return '@@MARCAR:' + pessoas.indexOf(pessoa) + '@@';
  });

  const mentions = [];
  for (const pessoa of paraMarcar.keys()) {
    const jid = await resolverJidMencao(sock, pessoa, dados);
    const indice = pessoas.indexOf(pessoa);
    if (jid) {
      if (!mentions.includes(jid)) mentions.push(jid);
      t = t.split('@@MARCAR:' + indice + '@@').join('@' + numeroDoJid(jid));
    } else {
      t = t.split('@@MARCAR:' + indice + '@@').join(pessoa.nome);
    }
  }

  // Rede final: sobrou "@<digitos longos>" sem mentions correspondente, sai.
  t = t.replace(/@(\d{7,})/g, (inteiro, numero) =>
    mentions.some((j) => numeroDoJid(j) === numero) ? inteiro : ''
  );
  t = t.replace(/[ \t]{2,}/g, ' ').replace(/ ([,.!?;:])/g, '$1').trim();
  return { texto: t, mentions };
}

// Destino do PV de quem chamou: SO JID de telefone resolvido de verdade
// (participantAlt, cache de identidade, lidMapping do Baileys ou
// participantes do grupo). LID nao resolvido devolve '' — quem chama
// avisa no grupo e pede pra pessoa chamar no PV, nunca confirma envio
// que nao aconteceu nem cola a continuacao no grupo.
async function resolverJidPV(sock, dados) {
  if (!dados) return '';
  const candidatos = [dados.remetente, dados.remetenteAlt, dados.participant, dados.participantAlt]
    .map(normalizarJid).filter(Boolean);
  const pnDireto = candidatos.find(ehJidTelefone);
  if (pnDireto) return pnDireto;

  const pessoas = dados.pessoas || [];
  const pessoa = acharPorNumero(pessoas, numeroDoJid(dados.remetente)) ||
    acharPorNumero(pessoas, numeroDoJid(dados.remetenteAlt));
  const jidsConhecidos = [...new Set([
    ...candidatos,
    ...((pessoa && pessoa.jids) || [])
  ].map(normalizarJid).filter(Boolean))];
  const pnPessoa = jidsConhecidos.find(ehJidTelefone);
  if (pnPessoa) return pnPessoa;

  const conhecida = identidadeConhecida(jidsConhecidos);
  if (conhecida) {
    const pnCache = [...conhecida.jids].find(ehJidTelefone);
    if (pnCache) return pnCache;
  }

  const lids = jidsConhecidos.filter(ehLid);
  // Mapa LID->PN do Baileys.
  try {
    const lidMapping = sock && sock.signalRepository && sock.signalRepository.lidMapping;
    if (lidMapping && typeof lidMapping.getPNForLID === 'function') {
      for (const lid of lids) {
        const pn = await comTimeout(lidMapping.getPNForLID(lid), 1500);
        const limpo = normalizarJid(typeof pn === 'string' ? pn : pn && (pn.pn || pn.jid || pn.phoneNumber));
        if (ehJidTelefone(limpo)) {
          registrarIdentidade([lid, limpo], pessoa && pessoa.nome);
          return limpo;
        }
      }
    }
  } catch {}

  // Participantes do grupo: casa pelo LID e pega o telefone do mesmo
  // participante (id, lid ou phoneNumber, com ou sem dominio).
  try {
    if (dados.ehGrupo && dados.chatId && sock && typeof sock.groupMetadata === 'function') {
      const meta = await comTimeout(sock.groupMetadata(dados.chatId), 3000);
      const participantes = (meta && meta.participants) || [];
      for (const participante of participantes) {
        const ids = idsDoParticipante(participante);
        const foneCru = digitos(participante && participante.phoneNumber);
        if (foneCru && !ids.some(ehJidTelefone)) ids.push(foneCru + '@s.whatsapp.net');
        if (!ids.some((id) => jidsConhecidos.includes(id))) continue;
        const pn = ids.find(ehJidTelefone);
        if (pn) {
          registrarIdentidade([...jidsConhecidos, ...ids], nomeDoParticipante(participante) || (pessoa && pessoa.nome));
          return pn;
        }
      }
    }
  } catch {}

  return ''; // LID nao resolvido: sem PV, sem confirmacao falsa.
}

module.exports = {
  digitos,
  numeroDoJid,
  ehJidTelefone,
  ehLid,
  normalizarJid,
  limparNome,
  montarPessoas,
  acharPorNumero,
  acharPorNome,
  sanitizarTextoParaLeitura,
  resolverJidMencao,
  resolverJidPV,
  prepararTextoComMencoes,
  registrarIdentidade,
  identidadeConhecida,
  idsDoParticipante,
  enriquecerComParticipantesGrupo
};
