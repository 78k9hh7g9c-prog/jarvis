// whatsapp/conexao.js
// Lógica: conectar no WhatsApp com Baileys, só por QR.
// Salva QR em qr.txt para ler no TedHost.
// Ignora mensagem velha na inicialização, usando definirInicio do leitor.
// Reconecta sozinho se cair, sem duplicar sessão.
// Fechado com leitor.js: chama definirInicio antes de receber mensagem e de novo quando abre.[span_1](start_span)[span_1](end_span)

const fs = require('fs'); // Módulo nativo para manipular arquivos de QR code[span_2](start_span)[span_2](end_span)
const path = require('path'); // Módulo nativo para montar caminhos de diretórios e arquivos[span_3](start_span)[span_3](end_span)
const pino = require('pino'); // Logger utilizado pelo Baileys[span_4](start_span)[span_4](end_span)
const { default: makeWASocket, useMultiFileAuthState, fetchLatestBaileysVersion, DisconnectReason, Browsers } = require('@whiskeysockets/baileys'); // Funções e constantes do Baileys[span_5](start_span)[span_5](end_span)
const { definirInicio } = require('./leitor'); // Marca o timestamp inicial para ignorar mensagens antigas[span_6](start_span)[span_6](end_span)

const AUTH_DIR = path.join(__dirname, '..', 'auth'); // Pasta onde ficam salvas as credenciais de sessão[span_7](start_span)[span_7](end_span)
const QR_TXT = path.join(__dirname, '..', 'qr.txt'); // Caminho do arquivo de texto com o QR code atual[span_8](start_span)[span_8](end_span)

// Remove o arquivo qr.txt se existir
function apagarQr() {
  try { if (fs.existsSync(QR_TXT)) fs.unlinkSync(QR_TXT); } catch (e) {} // Apaga qr.txt ignorando falhas de E/S[span_9](start_span)[span_9](end_span)
}

// Salva o QR code em arquivo e avisa no console
function salvarQr(qr) {
  try { fs.writeFileSync(QR_TXT, qr); } catch (e) {} // Grava o texto do QR code para leitura no painel[span_10](start_span)[span_10](end_span)
  console.log('QR gerado. Abra o qr.txt no TedHost e escaneie.'); // Informa que o QR está disponível[span_11](start_span)[span_11](end_span)
}

// Inicializa o socket do WhatsApp com Baileys e configura eventos de conexão e mensagens
async function conectar(onMensagem, onPronto) {
  definirInicio(Date.now()); // Define marco inicial antes de abrir o socket[span_12](start_span)[span_12](end_span)
  if (!fs.existsSync(AUTH_DIR)) fs.mkdirSync(AUTH_DIR, { recursive: true }); // Cria pasta de autenticação se ainda não existir[span_13](start_span)[span_13](end_span)
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR); // Carrega estado multi-arquivo de autenticação[span_14](start_span)[span_14](end_span)
  const { version } = await fetchLatestBaileysVersion(); // Busca a versão mais recente suportada do protocolo WA[span_15](start_span)[span_15](end_span)

  const sock = makeWASocket({
    version, // Versão do WhatsApp Web utilizada na conexão[span_16](start_span)[span_16](end_span)
    auth: state, // Credenciais persistidas em disco[span_17](start_span)[span_17](end_span)
    logger: pino({ level: 'silent' }), // Silencia logs internos excessivos do Baileys[span_18](start_span)[span_18](end_span)
    browser: Browsers.macOS('Desktop'), // Identifica a sessão como cliente desktop macOS[span_19](start_span)[span_19](end_span)
    syncFullHistory: false, // Evita sincronizar histórico completo na entrada[span_20](start_span)[span_20](end_span)
    markOnlineOnConnect: false, // Não marca presença online automaticamente ao conectar[span_21](start_span)[span_21](end_span)
    generateHighQualityLinkPreview: false // Evita geração pesada de prévia de links[span_22](start_span)[span_22](end_span)
  });

  sock.ev.on('creds.update', saveCreds); // Persiste credenciais sempre que forem atualizadas[span_23](start_span)[span_23](end_span)

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update; // Extrai estado da conexão, motivo de queda e QR[span_24](start_span)[span_24](end_span)
    if (qr) salvarQr(qr); // Salva novo QR code sempre que o WhatsApp solicitar pareamento[span_25](start_span)[span_25](end_span)
    if (connection === 'open') {
      apagarQr(); // Remove qr.txt assim que a conexão abre[span_26](start_span)[span_26](end_span)
      definirInicio(Date.now()); // Atualiza o timestamp inicial no momento em que fica online[span_27](start_span)[span_27](end_span)
      console.log('Jarves conectado.'); // Confirma conexão ativa no console[span_28](start_span)[span_28](end_span)
      if (onPronto) onPronto(sock); // Dispara callback de inicialização concluída, se fornecido[span_29](start_span)[span_29](end_span)
    }
    if (connection === 'close') {
      const motivo = lastDisconnect && lastDisconnect.error && lastDisconnect.error.output && lastDisconnect.error.output.statusCode; // Lê código HTTP/Baileys do encerramento[span_30](start_span)[span_30](end_span)
      if (motivo === DisconnectReason.loggedOut) {
        console.log('Sessão deslogada. Apague a pasta auth e gere QR novo.'); // Avisa quando a sessão foi encerrada no aparelho[span_31](start_span)[span_31](end_span)
        return; // Não tenta reconectar automaticamente se foi deslogado[span_32](start_span)[span_32](end_span)
      }
      console.log('Conexão caiu. Tentando reconectar em 3 segundos.'); // Registra tentativa de reconexão[span_33](start_span)[span_33](end_span)
      setTimeout(() => conectar(onMensagem, onPronto), 3000); // Agenda nova tentativa após 3 segundos[span_34](start_span)[span_34](end_span)
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return; // Processa apenas notificações novas de mensagens[span_35](start_span)[span_35](end_span)
    for (const msg of messages) {
      if (onMensagem) await onMensagem(sock, msg); // Encaminha cada mensagem para o handler externo[span_36](start_span)[span_36](end_span)
    }
  });

  return sock; // Retorna a instância do socket criada[span_37](start_span)[span_37](end_span)
}

module.exports = { conectar }; // Exporta a função principal de conexão[span_38](start_span)[span_38](end_span)
