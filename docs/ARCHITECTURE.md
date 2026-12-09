# Arquitetura

## Componentes

| Componente | Responsabilidade |
| --- | --- |
| Popup | Preferências, captura iniciada pelo anfitrião, estado da transmissão, administração da sala e chat. |
| Service worker Manifest V3 | Prepara um único documento offscreen e encaminha consultas, administração e encerramento. Atualiza o ícone da extensão. |
| Documento offscreen | Abre o seletor nativo com getDisplayMedia, mantém as tracks, a sala, as conexões WebRTC, a amostragem e o heartbeat. |
| Site do espectador | Entrada anônima pelo convite, player responsivo, volume local, qualidade individual e chat. O módulo Supabase é carregado ao entrar. |
| Supabase | Sessão anônima, autorização, vagas, senhas, convites, revogação, expiração e relay Realtime privado. |

O popup prepara o documento offscreen antes de habilitar a captura. O clique do anfitrião envia a solicitação diretamente a esse documento para conservar a ativação do usuário exigida pelo seletor do navegador. A captura é local e continua quando o popup fecha. O service worker pode ser encerrado e reativado pelo navegador enquanto o documento offscreen e a transmissão seguem ativos.

Mudar de fonte mantém a sala e tenta substituir as tracks dos transmissores. Até a nova captura ser obtida, a anterior continua ativa. A troca incompatível com um peer pode causar uma reconexão naquele espectador. A substituição de qualidade atua nos transmissores e preserva a sessão e as tracks de áudio.

## WebRTC e qualidade

Cada espectador recebe uma conexão P2P individual com o anfitrião. O Supabase encaminha a negociação e mensagens de sala. A mídia segue diretamente entre os navegadores. A referência de bitrate, o teto de FPS e a escala do transmissor são aplicados por conexão. O navegador também pode reduzir a resolução, o FPS ou o bitrate efetivo. As estatísticas distinguem captura, parâmetros e recepção. O upload é a soma dos bytes enviados por transporte, com uma amostra a cada três segundos no anfitrião.

O áudio disponível depende da seleção e do navegador. O aplicativo solicita o áudio da fonte escolhida, prefere Opus e negocia estéreo quando possível. O volume e o mudo do player atuam somente no espectador. A captura pede ao navegador para manter o áudio local. O NightShare não reproduz uma segunda cópia no anfitrião.

O chat roda no canal de dados WebRTC. O anfitrião valida, identifica e encaminha as mensagens aos peers ativos. As mensagens ficam em memória durante a sessão. A interface pode desativar o chat sem alterar áudio e vídeo.

## Salas e sinalização

O código do convite fica no fragmento da URL. A RPC determina o acesso a partir do usuário autenticado. Sala e vaga são renovadas a cada 20 segundos e expiram em 90 segundos sem renovação. O relay aceita mensagens de tipos e tamanhos previstos. O anfitrião recebe em um tópico próprio da sala e os espectadores têm tópicos distintos. O controle de época da negociação impede que respostas atrasadas de uma conexão alimentem sua substituta.

Veja [Segurança](SECURITY.md) para detalhes de migração, retenção e papéis, [Privacidade](PRIVACY.md) para os dados envolvidos e [Relatório de testes](TEST_REPORT.md) para as medições.
