# NightShare V2.0.0 · Relatório da candidata

Auditoria de 9 de dezembro de 2026 na branch `feature/configuracoes-transmissao`. O candidato é instalável localmente. A aprovação de produção depende da integração entre a extensão, um viewer HTTPS de homologação e o Supabase com as migrations da V2, além da validação das fontes de áudio declaradas compatíveis. O projeto hospedado foi consultado em modo somente leitura. A versão estável e a release do GitHub permanecem como estavam.

## Ambiente e evidência

Windows 11 Pro 10.0.26300. Google Chrome 159.0.8154.58, Edge 158.0.4370.61, Opera GX 141.0.6089.56 (Chromium 158.0.8127.37) e Firefox distribuído pelo Playwright. Os testes de navegador rodaram em perfis isolados. A suíte nativa usou o seletor Chromium com seleção automática de uma aba de teste e mídia capturada pelo navegador. A extensão de teste incluía o viewer e uma sinalização local. A suíte web usou a página via HTTP em localhost, WebRTC real, mídia gerada em canvas/WebAudio e a mesma sinalização local. A suíte SQL executou as migrations em PostgreSQL isolado com pgcrypto e interfaces simuladas de Auth e Broadcast.

| Funcionalidade | Resultado esperado | Resultado obtido | Status | Evidência ou escopo |
| --- | --- | --- | --- | --- |
| Instalação e popup | Manifest V3 carrega a extensão e abre o painel | Build carregado e assets renderizados | APROVADO | `tests/brand-browser.mjs` e verificador de distribuição |
| Captura anterior pelo worker | A seleção chega ao estado ao vivo | Implementação anterior falhou no worker sem aba de destino | REPROVADO | Regressão reproduzida antes da correção. O caso equivalente da V2 passou abaixo. |
| Captura real de aba | Vídeo e som chegam ao espectador | Vídeo decodificado, Opus com bytes e energia positivos | APROVADO | `tests/native-extension-browser.mjs`, Chrome, Edge e Opera GX |
| Fechar popup, reiniciar worker e retomar popup | Transmissão e sala continuam ativas | Worker encerrou e reiniciou, link persistiu e havia um documento offscreen | APROVADO | Sessão nativa nos três Chromium. Suspensão ociosa natural e clique pelo ícone da barra ainda requerem conferência manual. |
| Indicador LIVE e encerramento | Badge acompanha a sessão e o espectador recebe o fim | LIVE durante a captura e badge limpo após encerrar | APROVADO | Sessão nativa, confirmação de encerramento e estado final do viewer |
| Troca de fonte | Preservar convite, sessão e peer | Outro vídeo e novos tons de áudio com mesmo link, início e peer | APROVADO | Segunda aba do seletor nativo nos três Chromium |
| Captura de janela e monitor | Seleção nativa entrega vídeo e, conforme a fonte, áudio | Pendente com fontes de janela e monitor | NÃO TESTADO | Apenas a categoria de aba foi selecionada no ensaio nativo. |
| Cancelamento do seletor | Preservar a sala durante troca abortada | Erro `NotAllowedError` injetado, link e mídia preservados | PARCIAL | Suíte web. Cancelamento manual no seletor nativo pendente. |
| Copiar convite e preferências do popup | Copiar link e preservar ajustes | Estado e interface cobertos por teste do popup em perfil de navegador | PARCIAL | A cobertura do badge e do mock de cópia está em `tests/brand-browser.mjs`. |
| Estéreo de aba | Preservar canais distintos na captura e na troca | Primeira tentativa reproduziu a mesma frequência dominante nos dois canais. O pedido de dois canais recuperou os pares distintos antes e depois da troca. | APROVADO | Chrome, Edge e Opera GX. Pares de origem 440/690 Hz e 1040/1290 Hz, medidos por canal no viewer. |
| YouTube, música comercial e jogos | Áudio contínuo nas fontes compatíveis | A fonte nativa testada gerou tons WebAudio | NÃO TESTADO | Aplicativos e conteúdos reais, sincronismo A/V, distorção, retorno no alto-falante e eco acústico pendentes. |
| Áudio de sistema | Oferecer áudio conforme suporte do seletor | A política do navegador e do sistema decide quais fontes fornecem faixa | LIMITAÇÃO TÉCNICA | A aplicação solicita áudio da fonte e preservação da reprodução local. Usa somente a faixa concedida. |
| Volume, mudo, pausa e retorno ao vivo | Controles locais preservam os demais viewers | Volume, restauração, atalhos e continuidade de outra conexão passaram | APROVADO | `tests/viewer-browser.mjs`, Chrome, Edge, Opera GX e Firefox |
| Tela cheia, cinema e Picture-in-Picture | Entrar e sair pelos controles disponíveis | Modos executados nos quatro ambientes de teste | APROVADO | PiP nativo, saída via Esc e fallback de tela cheia. Detecção de suporte na interface. |
| Ocultação, cursor, foco e toque | Barra e cursor reaparecem com interação | Teclado, foco, menus, inatividade, cursor e toque sintético passaram | APROVADO | Chrome, Edge, Opera GX e Firefox. Tecnologias assistivas e toque físico pendentes. |
| Temas, painel e responsividade | Temas persistem e controles cabem no viewport | Temas claro, escuro e sistema, painel e oito tamanhos simulados | APROVADO | 360×640, 640×360, 800×1080, 1366×768, 1920×1080, 2560×1440, 3440×1440 e 3840×2160. |
| Convite, conexão, erros e estatísticas | Estados e números acompanham a sessão | Convite inválido, convite revogado, feedback de autoplay bloqueado, codec, métricas e encerramento | APROVADO | WebRTC local. Autoplay bloqueado injetado. |
| Qualidade individual e áudio | Mudar somente o peer alvo e manter áudio | Alteração de resolução em uma conexão, teto do anfitrião, áudio contínuo e volta ao automático | APROVADO | Quatro navegadores na suíte web. |
| Chat e XSS | Exibir texto literal, limitar envio e limpar ao desligar | Texto com marcação apareceu literalmente, segundo envio imediato bloqueado e histórico limpo | APROVADO | WebRTC local e testes de validação. |
| Senha, sala lotada, bloqueio e sessão expirada | Admitir somente quem tem autorização e vaga | Regras, prazos e erros validados no SQL isolado | PARCIAL | A interface, o Auth e as políticas Realtime hospedadas precisam de teste integrado com essas respostas. |
| Rotação, remoção e autorização | Convite antigo rejeitado e revogação encerra apenas o peer alvo | Rotação e remoção executadas em WebRTC local, RLS e RPCs verificadas no SQL | PARCIAL | Falta homologar com Auth e Realtime reais. |
| De um a quatro espectadores | Conectar, contar, medir e liberar peers | Quatro peers reais locais com contagem e saídas verificadas | PARCIAL | Medições abaixo. Entradas concorrentes em perfis e redes isoladas e medição de GPU e RAM do sistema pendentes. Limite testado no PostgreSQL isolado. |
| Reconexão do espectador | Recuperar mídia e manter contagem | Falha do peer injetada, novo peer entrou na mesma sala | PARCIAL | WebRTC local, sem emulação de Wi-Fi, latência ou perda. |
| Heartbeat e indisponibilidade | Manter sala durante falha transitória | Um erro de heartbeat foi injetado no ensaio prolongado | PARCIAL | HRPCs com timeout testadas separadamente. Queda real do Supabase e do WebSocket, desconexão do anfitrião e reconexão externa pendentes. |
| Internet lenta, latência, perda e oscilação | Adaptação reage e recupera qualidade | Política adaptativa exercitada com métricas de teste | PARCIAL | Não houve condicionamento da rede entre máquinas. |
| NAT restritivo e CGNAT | Conectar quando há rota ICE viável | Configuração usa STUN; alguns pares exigem TURN | LIMITAÇÃO TÉCNICA | Não houve ensaio entre redes diferentes. |
| Extensão em Opera padrão e Brave | Instalar, captar e transmitir | Navegadores ausentes da matriz executada | NÃO TESTADO | Opera GX consta separadamente. |
| Viewer em Opera padrão, Brave e Safari | Assistir e usar os controles compatíveis | Navegadores ausentes da matriz executada | NÃO TESTADO | Use a matriz de versões deste relatório. |
| Linux, macOS, Android, iOS e tablets | Reproduzir e interagir em dispositivos reais | Layouts móveis simulados no Windows | NÃO TESTADO | Sistemas e dispositivos físicos pendentes. |
| RLS, RPCs, limpeza e helper de DDL | Restringir ações e excluir registros expirados | Migrations passaram no PostgreSQL isolado | APROVADO | `tests/room-security.mjs`. Inclui teste de preservação de sala ativa e do gatilho de DDL. |
| Supabase hospedado e cron | Migrations e job executados no ambiente integrado | Históricos divergentes, job semanal ativo sem histórico de execução e limpeza V2 ausente | PARCIAL | Projeto Free auditado somente para leitura. Ver detalhes em [Segurança](SECURITY.md). |
| Dependências, chaves e compilação | Instalação reproduzível, artefatos válidos e sem chaves privadas | Instalação, auditoria, testes e verificador de distribuição executados | APROVADO | `npm ci`, `npm audit`, `npm test`, `npm run build`, `npm run verify:dist` e inspeção do ZIP. |
| Site público e integração Vercel | Viewer HTTPS, sem indexação e ligado à nova extensão | Raiz estável respondeu 200 com HTTPS, no-referrer e noindex. A CLI local está desconectada. | PARCIAL | Build local completo. Preview, headers servidos da V2 e integração hospedada pendentes. |

## Matriz de qualidade de vídeo

Chrome 159, duas pontas na mesma máquina, fonte gerada no canvas, RTP real em janela de quatro segundos após estabilização inicial. Dimensões e FPS vieram de `getStats()` e `getSettings()`. O bitrate é a taxa de vídeo enviado observada, em Mbps. O cenário 1080p/30 usou teto manual de 6 Mbps; os demais usaram o teto automático de cada perfil. O Opus entregou de 47.977 a 49.265 bytes por cenário. O codificador reportou limitação por banda em todas as combinações. As dimensões enviadas e recebidas preservaram a proporção aproximada do canvas; recortes e proporções de outras fontes ainda precisam de verificação.

| Solicitação | Captura | Enviado | Recebido | FPS recebidos | Mbps | Status |
| --- | --- | --- | --- | ---: | ---: | --- |
| 480p/30 | 854×480 | 639×360 | 639×360 | 29,82 | 0,230 | PARCIAL |
| 480p/60 | 854×480 | 427×240 | 427×240 | 54,87 | 0,355 | PARCIAL |
| 720p/30 | 1280×720 | 960×540 | 960×540 | 30,14 | 0,509 | PARCIAL |
| 720p/60 | 1280×720 | 960×540 | 960×540 | 51,18 | 0,554 | PARCIAL |
| 1080p/30 | 1920×1080 | 960×540 | 960×540 | 30,08 | 0,334 | PARCIAL |
| 1080p/60 | 1920×1080 | 1280×720 | 1280×720 | 51,54 | 0,506 | PARCIAL |
| 1440p/30 | 2560×1440 | 1280×720 | 1280×720 | 29,91 | 0,431 | PARCIAL |
| 1440p/60 | 2560×1440 | 1280×720 | 1280×720 | 52,97 | 0,525 | PARCIAL |
| 2160p/30 | 3840×2160 | 2560×1440 | 2560×1440 | 29,86 | 0,744 | PARCIAL |
| 2160p/60 | 3840×2160 | 1920×1080 | 1920×1080 | 49,34 | 0,937 | PARCIAL |

## Audiência e duração

Janelas aproximadas de seis segundos no mesmo perfil Chromium. O upload soma os bytes de transporte dos peers do anfitrião. A CPU soma os tempos dos processos Chromium observados na amostra e é expressa em núcleos lógicos equivalentes. O heap JS é o tamanho usado no renderer observado via CDP. GPU, RAM global, memória nativa e CPU de outras máquinas não foram medidas.

| Espectadores | Upload (Mbps) | CPU do navegador (núcleos) | Heap JS (MB) |
| ---: | ---: | ---: | ---: |
| 1 | 0,694 | 0,405 | 7,20 |
| 2 | 1,273 | 0,699 | 6,51 |
| 3 | 1,435 | 0,803 | 6,75 |
| 4 | 1,628 | 0,872 | 7,80 |

Uma primeira tentativa longa foi interrompida após a amostra do minuto 9, quando o navegador de teste fechou. A causa do fechamento não foi confirmada. Uma repetição isolada foi iniciada com métrica a cada minuto. Os ensaios de 30 minutos, 1 hora, 2 horas e 4 horas ficam **NÃO TESTADO** nesta auditoria. Para reproduzir, execute `tests/viewer-browser.mjs` com o caminho de `playwright/index.mjs`, um executável Chromium e `NIGHTSHARE_SOAK_SECONDS` em 900, 1800, 3600, 7200 ou 14400. Testes de laboratório não medem o funcionamento do serviço Supabase durante a sessão.

## Correções, desempenho e entrega

- O seletor passou para `getDisplayMedia` no offscreen, acionado pelo popup. O manifesto deixou de solicitar `desktopCapture`. A captura solicita estéreo como preferência quando o navegador fornece áudio. [Captura em extensão Chromium](https://developer.chrome.com/docs/extensions/how-to/web-platform/screen-capture)
- A troca e o encerramento encerram faixas aposentadas. A sincronização do heartbeat evita sobrescrever alterações recentes do anfitrião. O viewer serializa liberação e renovação de vaga, e o conteúdo distribuído trata falhas de sinalização ICE tardias sem derrubar o peer.
- As estatísticas pausam em abas ocultas e o popup coleta dados detalhados quando a seção está aberta. Preferências locais corrompidas e erros de serviço passaram a ter tratamento de recuperação. A janela de RPC é limitada a 10 segundos.
- O JavaScript inicial do viewer caiu de 248,61 kB para cerca de 29,56 kB, ou de 68,22 kB para 11,72 kB gzip, cerca de 83% de redução inicial. O SDK representa um chunk carregado na entrada de cerca de 220,90 kB ou 57,62 kB gzip. Valores do Vite em disco. A coleta não mede latência real de carregamento em rede.
- Arquivos de execução revisados nesta auditoria incluem `manifest.json`, `package.json`, `package-lock.json`, `vercel.json`, `src/background.js`, `src/backend.js`, `src/host.js`, `src/offscreen.js`, `src/peer.js`, `src/popup.js` e `src/viewer.js`. Automação e evidências ficam em `.github/workflows/checks.yml`, `scripts/`, `tests/`, `supabase/migrations/20261209190909_audit_restrict_rls_event_helper.sql` e nos documentos da V2.
- Os artefatos ficam em `dist/viewer`, `dist/extension` e `dist/NightShare-v2.0.0-extension.zip`. Veja [Instalação e publicação](INSTALLATION.md), [Arquitetura](ARCHITECTURE.md), [Changelog](../CHANGELOG.md) e [Solução de problemas](TROUBLESHOOTING.md).
