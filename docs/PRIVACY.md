# Privacidade do NightShare

O NightShare permite transmitir tela e áudio da fonte para espectadores autorizados por um convite privado. O anfitrião inicia o compartilhamento pela extensão e autoriza a fonte no seletor nativo do navegador. Pode interromper a captura pela extensão ou pelos controles nativos. A extensão solicita a permissão **offscreen** para manter a sessão com o popup fechado.

## Mídia e rede

O vídeo e o áudio seguem diretamente entre anfitrião e espectadores por WebRTC. O NightShare não implementa captura de microfone nem gravação ou armazenamento da mídia. O sistema operacional e o navegador determinam quais fontes incluem áudio. Conexões P2P e servidores STUN podem revelar endereços e outros metadados de rede entre participantes autorizados e provedores da infraestrutura.

## Convites, sessões e senhas

O Supabase cria identidades anônimas para autorizar a sala e encaminhar a sinalização. A aplicação não solicita nome, cadastro, localização ou endereço IP para a lista de espectadores. O anfitrião vê rótulos temporários e métricas de conexão e vídeo. O código do convite fica no fragmento da URL. A senha, quando usada, é enviada à RPC por HTTPS e armazenada na forma de hash bcrypt. As preferências e a sessão anônima são mantidas no navegador para que seja possível retomar o acesso.

As salas e as autorizações ficam no banco durante a transmissão e são removidas por manutenção após expirar. Os dados de sinalização podem ficar até três dias no Broadcast gerenciado do Supabase. A infraestrutura de hospedagem, autenticação e conexão pode aplicar suas próprias políticas de registros técnicos e retenção. [Retenção do Broadcast](https://supabase.com/docs/guides/realtime/broadcast)

## Chat

O anfitrião pode ativar o chat. Quando ativo, o texto é encaminhado aos espectadores conectados usando os canais WebRTC, com nomes temporários e horário. A interface mantém no máximo 60 mensagens em memória e descarta o histórico ao desativar o chat ou encerrar a sessão. O NightShare não oferece armazenamento de histórico, anexos ou mensagens privadas.

Veja [Segurança](SECURITY.md) para detalhes sobre autorização, retenção e encerramento da sala.
