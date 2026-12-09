# NightShare — Roadmap

## Etapa 1 · Transmissão em segundo plano

A implementação e a validação histórica estão registradas em [docs/etapa-1.md](docs/etapa-1.md). A Etapa 2 usa o mesmo fluxo de captura offscreen, convite privado, sinalização e encerramento.

## Etapa 2 · Qualidade e desempenho

- [x] Limites independentes de 480p, 720p, 1080p, 1440p e 4K a 30 ou 60 FPS, com escala proporcional sem ampliação no encoder.
- [x] Bitrate automático por resolução e FPS e limite manual de 1 a 35 Mbps por espectador.
- [x] Ajuste de qualidade na sala ativa via parâmetros RTP. Cada conexão adapta seu próprio vídeo e recupera qualidade gradualmente. O controle de congestionamento do WebRTC continua ativo.
- [x] Perfis Jogos, Vídeos e filmes, e Apresentações e leitura, com ajustes de prioridade de resolução/FPS e dica de conteúdo.
- [x] Seções recolhíveis no popup, preferências persistidas e estatísticas de captura, envio, rede, codecs e conexões.
- [x] Áudio da fonte com preferência por Opus, negociação de estéreo entre navegadores compatíveis e manutenção da track em alterações de qualidade.
- [x] Canal de dados por conexão preparado para preferências individuais sem alteração visual no site do espectador.
- [x] Amostragem a cada 3 segundos no documento offscreen, liberação de tracks, conexões e timers no encerramento e verificação periódica de sala pelo espectador quando desconectado.

### Protocolo de qualidade individual

O anfitrião abre o canal de dados **nightshare-quality-v1** em cada conexão. Exemplo para limitar a 720p e 30 FPS: **{"quality":"720","fps":30,"mbps":3}**. O campo **mbps** é opcional. A página envia somente a resolução e acompanha os FPS do anfitrião. **{"quality":"auto"}** remove os limites pedidos pelo espectador. O anfitrião valida o formato e aplica o menor limite entre a configuração da sala, a captura e a solicitação válida. A adaptação pode reduzir o envio adicionalmente.

### Testes executados

| Cenário | Ambiente e resultado |
| --- | --- |
| Cinco resoluções e 30/60 FPS | Node.js, teste das dez combinações de dimensões, FPS e bitrate automático. Aprovado. |
| Bitrate manual | Node.js, valores de borda 1 e 35, decimal, valores inválidos e preferências anteriores. Chrome, aplicação de 1 Mbps em conexão ativa. Aprovado. |
| Alteração de qualidade e recuperação | Chrome headless, redução de 720p para 480p/30 e retorno a 720p com a conexão original. Aprovado. |
| Congestionamento e codificação | Node.js, amostras controladas de perda, RTT, banda e pressão de CPU, com teste dos períodos de redução e recuperação. Aprovado em simulação. |
| Múltiplos espectadores | Chrome headless, duas conexões WebRTC simultâneas com 720p e 480p. Aprovado. |
| Preservação de áudio | Chrome headless, negociação Opus estéreo com áudio sintético e codec mantido durante a alteração de vídeo. Aprovado. |
| Estatísticas e upload | Node.js, deltas por transporte e campos ausentes. Chrome headless, leitura real dos contadores RTP e de transporte via getStats(). Aprovado. |
| Encerramento e liberação | Chrome headless, tracks sintéticas encerradas e conexões fechadas. Aprovado. |
| Compilação | npm run build gerou dist/extension e dist/viewer. Aprovado. |

Reproduza os testes de lógica com **node --test tests/quality.test.js**. Para o teste WebRTC, execute **npm run dev**, abra **/tests/webrtc.html** no endereço exibido pelo Vite e clique em **Run WebRTC smoke test**. O teste usa mídia sintética e conexões locais de navegador.

### Validação pendente

- [ ] Exercitar a extensão instalada com seletor nativo, sala Supabase, popup fechado, reinício do navegador, troca e cancelamento de fonte e encerramento pela interface.
- [ ] Medir captura e envio reais de todos os modos, incluindo 1080p, 1440p, 4K e 60 FPS sustentados em hardware representativo.
- [ ] Validar adaptação sob perda e latência reais, restabelecimento da sinalização, continuidade audível e sincronismo com fontes de aba, janela e tela em plataformas compatíveis.
- [ ] Confirmar estatísticas visíveis, persistência e acessibilidade do popup no Chrome instalado.

### Limites técnicos

A captura solicita até 4K/60 para permitir subir a qualidade sem voltar ao seletor. A fonte e o Chrome determinam o tamanho e FPS realmente capturados. Manter essa margem também pode aumentar o custo de captura. No modelo P2P, upload e codificação crescem com a audiência. O bitrate configurado é um teto por conexão para vídeo. A estimativa de upload acumulado usa os bytes de transporte observados nas coletas, podendo perder tráfego entre a última coleta e a saída do espectador. Áudio da fonte depende do sistema e da escolha no seletor. Estéreo depende da fonte, do navegador e da negociação Opus. Redes que bloqueiam a conexão direta continuam sujeitas às limitações de uma configuração STUN.

## Etapa 3 · Espectador

- [x] Cabeçalho compacto, player responsivo com controles nativos e painel recolhível persistente.
- [x] Tela de convite privado e estados de entrada, espera, transmissão, reconexão, encerramento, sala lotada, convite inválido e falha de conexão.
- [x] Qualidade individual confirmada pelo anfitrião, com opções calculadas a partir da captura e do limite configurado. O painel também exibe a resolução realmente recebida.
- [x] Contagem de conexões estabelecidas, atualizada pelo anfitrião através de cada canal de dados, e métricas do próprio espectador via WebRTC.
- [x] Temas claro, escuro e do sistema, favicon NightShare, foco visível e suporte a movimento reduzido.

O anfitrião publica somente o total de espectadores, as resoluções disponíveis, a seleção confirmada e o tipo de limitação do vídeo, quando identificado. A atualização usa o canal de dados já negociado com cada conexão. Quando a captura ou o limite do anfitrião torna uma seleção indisponível, a conexão volta ao modo automático.

### Testes executados

| Cenário | Ambiente e resultado |
| --- | --- |
| Entrada e links inválidos | Chrome, Edge, Opera GX e Firefox headless, sinalização local de teste. Convite válido, código malformado e convite indisponível verificados. |
| Vídeo, áudio, qualidade e audiência | Nos quatro navegadores, duas conexões WebRTC reais com mídia sintética. Redução individual para 480p, retorno ao automático, atualização de opções pelo anfitrião, bytes de áudio contínuos e contagem na entrada e saída. |
| Aparência, painel e tela cheia | Nos quatro navegadores, os três temas, persistência em uma nova página, painel recolhível, expansão da área de vídeo e tela cheia do elemento nativo. |
| Responsividade | Nos quatro navegadores, viewports de 360 × 640 a 3840 × 2160, incluindo orientação horizontal, sem rolagem horizontal ou abertura de nova conexão ao redimensionar. |
| Reconexão e encerramento | Nos quatro navegadores, falha de conexão injetada seguida de uma nova conexão real, saída voluntária e encerramento pelo anfitrião. |
| Lógica e compilações | Sete testes Node.js, incluindo métricas recebidas e limites por fonte. Site e extensão compilados com **npm run build**. |

Para reproduzir os testes de navegador, instale o Playwright em uma pasta temporária com **npm install --prefix <pasta-temporária> playwright**. Execute **node tests/viewer-browser.mjs <pasta-temporária>/node_modules/playwright/index.mjs <executável-do-navegador>**. Para Firefox, instale o navegador com o comando **install firefox** da CLI do Playwright e use **firefox** como último argumento. O teste usa o engine offscreen e a página do repositório com sinalização local e mídia sintética.

### Limites e validação pendente

- [ ] Validar a versão publicada com a extensão instalada, uma sala Supabase real e dispositivos físicos, incluindo seleção pelo controle de tela cheia nativo e fontes reais de áudio.
- A integração de qualidade e contagem requer o anfitrião desta etapa, distribuído na extensão. A página de desenvolvimento **/host.html** mantém o fluxo de teste legado.
- A lista de resoluções reflete o limite da captura, enquanto a resolução decodificada varia com a proporção da fonte, a rede e a adaptação. Métricas que o navegador não fornece aparecem como indisponíveis.

## Etapa 4 · Player personalizado

- [x] Barra flutuante com reprodução e pausa locais, volume e mudo persistentes, indicador ao vivo e ícones SVG.
- [x] Ocultação após três segundos de inatividade, cursor oculto em tela cheia e controles acessíveis por movimento, toque e foco de teclado.
- [x] Tela cheia do contêiner, expansão dentro da janela quando a API está indisponível, modo cinema independente e Picture-in-Picture nativo quando oferecido pelo navegador.
- [x] Estados de espera pelo vídeo, reprodução bloqueada, pausa e erro, com retomada local e manutenção dos estados de reconexão e encerramento da sala.
- [x] Atalhos, ajuda de teclado e menu de qualidade sincronizado com o painel lateral.
- [x] Sobreposição opcional de estatísticas a partir da mesma amostragem WebRTC usada no painel, incluindo codec de áudio e quadros descartados quando informados pelo navegador.

### Testes executados

| Cenário | Ambiente e resultado |
| --- | --- |
| Reprodução, pausa e retorno ao vivo | Chrome, Edge, Opera GX e Firefox headless, duas conexões WebRTC simultâneas com mídia sintética. Reprodução de vídeo e recepção de áudio verificadas. A pausa preservou o peer e a reprodução do outro espectador. A recuperação de bloqueio inicial foi exercitada com rejeição de autoplay injetada. |
| Áudio e persistência | Nos quatro navegadores, slider de volume, ajustes de 5% por atalho, mudo, restauração após volume zero e persistência em nova página. Os ajustes ficaram limitados ao espectador. |
| Controles, cursor e atalhos | Nos quatro navegadores, ocultação por inatividade, remoção da área clicável da barra oculta, retorno por movimento, foco e toque simulado, retenção com menu aberto e atalhos de teclado. O cursor foi verificado em tela cheia. |
| Modos de exibição | Nos quatro navegadores, tela cheia do contêiner, saída pelo controle e por Esc, clique duplo, fallback com a API desativada na suíte, modo cinema com restauração do painel e entrada e saída reais em Picture-in-Picture. |
| Qualidade e estatísticas | Nos quatro navegadores, alteração da resolução recebida em apenas uma conexão, sincronização entre barra e painel, continuidade dos bytes de áudio e leitura e desativação da sobreposição. O teste Node.js também verificou a leitura de quadros descartados e o estado de métricas ausentes. |
| Espera prolongada, reconexão e encerramento | Chrome, Edge e Opera GX validaram o aviso após espera de vídeo injetada. Os quatro navegadores passaram pela reconexão após falha simulada e pelo encerramento do anfitrião. |
| Temas e responsividade | Nos quatro navegadores, temas claro, escuro e do sistema e viewports de 360 × 640 a 3840 × 2160, com proporção preservada. |
| Compilação e lógica | **npm run build** gerou site e extensão. Os sete testes em **node --test tests/quality.test.js** passaram. |

O teste **tests/viewer-browser.mjs** usa a sinalização local documentada na Etapa 3 e percorre também os controles da Etapa 4. O foco de teclado no Firefox passou após retirar o elemento de vídeo da ordem de tabulação e deixar o contêiner e os botões como pontos de entrada.

### Limites e validação pendente

- [ ] Validar em aparelhos físicos, incluindo Safari no iPhone e Chrome no Android, áreas seguras e o comportamento das APIs nativas.
- [ ] Validar uma transmissão publicada com extensão instalada, Supabase real e áudio de uma fonte real.
- O navegador determina se o Picture-in-Picture está disponível. Quando a Fullscreen API não está disponível, a expansão mantém o player dentro da janela. Em navegadores que impedem ajuste programático de volume, o slider fica oculto e o nível depende do dispositivo.

## Etapa 5 · Identidade visual e Design System

- [x] Símbolo oficial, assinaturas SVG para fundos claros e escuros e versão monocromática.
- [x] PNGs transparentes de 16, 32, 48 e 128 px no manifesto da extensão, com badge LIVE preservado.
- [x] Favicon SVG e PNG, Apple Touch Icon, identificação NightShare e cor temática atualizada com a aparência do site.
- [x] Tokens compartilhados de cor, tipografia, espaçamento, controles, estados, movimento e sobreposições. Biblioteca SVG local aplicada ao popup, site e player.
- [x] Refinamento do link privado, métricas e ações do popup. Ajustes de hierarquia, contraste e foco na página do espectador.
- [x] Notificações reutilizáveis para confirmações e recuperação da conexão. Estados críticos conservam mensagens visíveis.
- [x] [Manual de identidade visual](docs/BRAND.md) e fontes da marca em **src/brand**.

### Validação

| Cenário | Como foi verificado |
| --- | --- |
| Marca, favicons e ícones | Extensão compilada carregada no Chrome. O teste decodifica os quatro PNGs, verifica dimensões, transparência e uso no manifesto. No site compilado, verifica favicon SVG, PNG e Apple Touch Icon. |
| Popup e estados | Chrome com a extensão carregada, verificação do badge LIVE pelo service worker e cenários simulados de início, troca de fonte, cópia, áudio indisponível e falha de conexão. Confirmações temporárias e erro persistente verificados. |
| Temas, contraste e acessibilidade | Chrome, troca claro/escuro/sistema, cor temática correspondente, foco visível pelo teclado, contraste dos pares de texto e controles e respeito a movimento reduzido. |
| Reprodução e responsividade | Suíte WebRTC executada com duas conexões locais, mídia sintética, qualidade individual, áudio, painel, tela cheia, PiP e reconexão. As larguras do espectador vão de 360 a 3840 px. Popup verificado a 320 px e 348 px. |
| Lógica e compilações | Sete testes Node.js e **npm run build** para site e extensão. |

Para repetir a verificação visual e de empacotamento, compile o projeto e execute **node tests/brand-browser.mjs <caminho-do-Playwright>/index.mjs <executável-do-Chrome>**. A verificação carrega a extensão em perfil temporário e usa uma sessão simulada para o popup. Para a regressão de mídia, use a suíte documentada na Etapa 3.

### Validação pendente

- [ ] Abrir uma transmissão publicada com extensão instalada, sala Supabase real e áudio de fonte real.
- [ ] Conferir a aparência em aparelhos físicos e o Apple Touch Icon na tela inicial do iOS.

## Etapa 6 · Segurança e gerenciamento da sala

- [x] Senha opcional validada no servidor, hash bcrypt e limite de tentativas.
- [x] Uma a quatro vagas reservadas no servidor, bloqueio de novas entradas e reconexão de participantes já autorizados.
- [x] Rotação segura do convite na mesma transmissão, com confirmação e invalidação para novas entradas.
- [x] Lista do anfitrião, revogação individual ou geral, fechamento do peer e verificação de leases no heartbeat.
- [x] Chat opt-in no popup e na página do espectador, com rótulos temporários, não lidas, limite de frequência e conteúdo literal em memória.
- [x] Sinalização autenticada por remetente e destinatário, proteção de chaves de servidor na compilação e revisão das permissões da extensão.
- [x] Migration versionada para expiração e manutenção, com auditoria somente leitura do projeto existente e do healthcheck semanal.

### Verificação

| Cenário | Ambiente |
| --- | --- |
| Senha, limite de tentativas, vaga, bloqueio, reconexão, rotação e revogação | PostgreSQL isolado via PGlite com pgcrypto e migrations reais. |
| RPC administrativa, acesso a outra sala, restrição de escrita, leitura RLS e frequência da sinalização | PostgreSQL isolado com as interfaces Auth e Broadcast simuladas. |
| Encerramento, expiração e exclusão de registros | PostgreSQL isolado. Inclui preservação de outra sala ativa durante a limpeza. |
| Texto literal, frequência e desativação do chat, rotação em sessão ativa e mídia | Navegador com conexões WebRTC reais, áudio e vídeo sintéticos e sinalização local. |
| Manifesto, badge, interfaces e compilações | Chrome com extensão local, testes Node.js e compilação do site e da extensão. |

O projeto hospedado foi auditado sem alterações. A migration e as interfaces ainda devem ser validadas juntas em homologação com Supabase Realtime real, incluindo agendamento de limpeza e o seletor nativo de captura. Veja [Segurança](docs/SECURITY.md) e [Privacidade](docs/PRIVACY.md) para instruções, retenção e limites do plano Free.

## Etapa 7 · Auditoria e candidata V2.0.0

- [x] Corrigir a abertura do seletor nativo no documento offscreen e verificar o ciclo de vida da captura de aba com áudio e troca de fonte.
- [x] Medir resolução, FPS e bitrate recebidos nas dez combinações de qualidade e medir sessões locais com até quatro espectadores.
- [x] Adiar a carga do cliente Supabase, limitar coletas de estatísticas, revisar erros e reforçar a distribuição com CSP e validação dos arquivos.
- [x] Preparar CI para pull requests, builds locais, ZIP de distribuição e documentação de operação.
- [ ] Validar extensão, viewer HTTPS e Supabase Realtime em homologação com as migrations da V2, inclusive limpeza, senha, capacidade e revogação.
- [ ] Verificar áudio nas fontes declaradas compatíveis, estéreo, sincronismo, cancelamento do seletor e reprodução local nos ambientes de lançamento.
- [ ] Completar testes prolongados e de redes distintas, revisar o relatório e obter aprovação para produção e release.

Veja as medições, o estado de cada cenário e as condições de lançamento no [relatório de testes](docs/TEST_REPORT.md).
