// whatsapp/conexao.js
// Lógica: conectar no WhatsApp com Baileys, só por QR.
// Salva QR em qr.txt para ler no TedHost.
// Ignora mensagem velha na inicialização, usando definirInicio do leitor.
// Reconecta sozinho se cair, sem duplicar sessão.
// Fechado com leitor.js: chama definirInicio antes de receber mensagem e de novo quando abre.

const fs = require('fs'); // Módulo nativo para manipular arquivos de QR code
const path = require('path'); // Módulo nativo para montar caminhos de diretórios e arquivos
const pino = require('pino'); // Logger utilizado pelo Baileys
const { default: makeWASocket, useMultiFileAuthState, fetchLatestBaileysVersion, DisconnectReason, Browsers } = require('@whiskeysockets/baileys'); // Funções e constantes do Baileys
const { definirInicio } = require('./leitor'); // Marca o timestamp inicial para ignorar mensagens antigas

const AUTH_DIR = path.join(__dirname, '..', 'auth'); // Pasta onde ficam salvas as credenciais de sessão
const QR_TXT = path.join(__dirname, '..', 'qr.txt'); // Caminho do arquivo de texto com o QR code atual

// Espera crescente entre reconexoes: 3s, 6s, 12s... teto 60s.
// Reconectar a cada 3s sem parar arrisca limitacao do numero.
function calcularEsperaReconexao(tentativa) {
  return Math.min(3000 * Math.pow(2, Math.max(0, tentativa || 0)), 60000);
}
let tentativasReconexao = 0; // Zera quando a conexao abre

// Remove o arquivo qr.txt se existir
function apagarQr() {
  try { if (fs.existsSync(QR_TXT)) fs.unlinkSync(QR_TXT); } catch (e) {} // Apaga qr.txt ignorando falhas de E/S
}

// Salva o QR code em arquivo e avisa no console
function salvarQr(qr) {
  try { fs.writeFileSync(QR_TXT, qr); } catch (e) {} // Grava o texto do QR code para leitura no painel
  console.log('QR gerado. Abra o qr.txt no TedHost e escaneie.'); // Informa que o QR está disponível
}

// Inicializa o socket do WhatsApp com Baileys e configura eventos de conexão e mensagens
async function conectar(onMensagem, onPronto) {
  definirInicio(Date.now()); // Define marco inicial antes de abrir o socket
  if (!fs.existsSync(AUTH_DIR)) fs.mkdirSync(AUTH_DIR, { recursive: true }); // Cria pasta de autenticação se ainda não existir
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR); // Carrega estado multi-arquivo de autenticação
  const { version } = await fetchLatestBaileysVersion(); // Busca a versão mais recente suportada do protocolo WA

  const sock = makeWASocket({
    version, // Versão do WhatsApp Web utilizada na conexão
    auth: state, // Credenciais persistidas em disco
    logger: pino({ level: 'silent' }), // Silencia logs internos excessivos do Baileys
    browser: Browsers.macOS('Desktop'), // Identifica a sessão como cliente desktop macOS
    syncFullHistory: false, // Evita sincronizar histórico completo na entrada
    markOnlineOnConnect: false, // Não marca presença online automaticamente ao conectar
    generateHighQualityLinkPreview: false // Evita geração pesada de prévia de links
  });

  sock.ev.on('creds.update', saveCreds); // Persiste credenciais sempre que forem atualizadas

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update; // Extrai estado da conexão, motivo de queda e QR
    if (qr) salvarQr(qr); // Salva novo QR code sempre que o WhatsApp solicitar pareamento
    if (connection === 'open') {
      tentativasReconexao = 0; // Sucesso zera a espera crescente
      apagarQr(); // Remove qr.txt assim que a conexão abre
      definirInicio(Date.now()); // Atualiza o timestamp inicial no momento em que fica online
      console.log('Jarves conectado.'); // Confirma conexão ativa no console
      if (onPronto) onPronto(sock); // Dispara callback de inicialização concluída, se fornecido
    }
    if (connection === 'close') {
      const motivo = lastDisconnect && lastDisconnect.error && lastDisconnect.error.output && lastDisconnect.error.output.statusCode; // Lê código HTTP/Baileys do encerramento
      if (motivo === DisconnectReason.loggedOut) {
        console.log('Sessão deslogada. Apague a pasta auth e gere QR novo.'); // Avisa quando a sessão foi encerrada no aparelho
        return; // Não tenta reconectar automaticamente se foi deslogado
      }
      const espera = calcularEsperaReconexao(tentativasReconexao++);
      console.log('Conexão caiu. Tentando reconectar em ' + Math.round(espera / 1000) + ' segundos.');
      setTimeout(() => conectar(onMensagem, onPronto), espera);
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return; // Processa apenas notificações novas de mensagens
    for (const msg of messages) {
      if (onMensagem) await onMensagem(sock, msg); // Encaminha cada mensagem para o handler externo
    }
  });

  return sock; // Retorna a instância do socket criada
}

module.exports = { conectar, calcularEsperaReconexao }; // Exporta a função principal de conexão
