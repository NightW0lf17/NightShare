# NightShare

Extensão Chrome Manifest V3 para transmitir uma tela, janela ou aba. O anfitrião compartilha um link privado e o espectador assiste pela página web, sem instalar a extensão ou preencher cadastro.

## Configuração

1. Crie um projeto Supabase e rode a [migração SQL](supabase/migrations/20261205212833_fluxshare_rooms.sql) pelo SQL Editor ou aplique-a usando o fluxo de migrações do seu projeto. Mantenha o esquema `flux_private` fora dos esquemas expostos pela Data API.
2. Habilite **Anonymous Sign-Ins** nas configurações de Auth. Em Realtime, desabilite o acesso público aos canais se o projeto for dedicado ao NightShare. A aplicação solicita canais privados em qualquer caso.
3. Copie `.env.example` para `.env` e preencha `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` com o URL e a chave publicável do projeto. Use essas mesmas variáveis na Vercel.
4. Importe este projeto na Vercel. O arquivo `vercel.json` compila e publica somente a página dos espectadores. Em `VITE_VIEWER_URL` no arquivo `.env` local, informe o URL HTTPS publicado. Para desenvolvimento local da página do espectador, use `http://localhost:5173/` e execute `npm run dev`.
5. Com Chrome 116+ e Node.js 22.12 ou superior, execute `npm ci` e `npm run build`. Os arquivos saem em `dist/viewer` e `dist/extension`. O Node.js é usado apenas durante o desenvolvimento e a compilação.
6. Abra `chrome://extensions`, ative o modo desenvolvedor e use **Carregar sem compactação** com a pasta `dist/extension`.

## Transmitir e assistir

Clique no ícone do NightShare para abrir o popup. Escolha um perfil e clique em **Escolher fonte e transmitir**. O seletor nativo permite escolher monitor, janela ou aba. Marque o áudio no seletor quando essa opção estiver disponível.

O documento offscreen mantém a transmissão enquanto o popup estiver fechado. Reabra o popup para acompanhar a duração, espectadores, link e qualidade. Use **Copiar link** para convidar um espectador. Na página do convite, selecione **Entrar na transmissão**. Se o navegador bloquear a reprodução automática com áudio, use **Reproduzir**. O anfitrião pode finalizar pelo painel ou pelo controle de compartilhamento do Chrome.

## Privacidade e capacidade

- O convite é um código aleatório no fragmento do URL. Qualquer pessoa com o link pode assistir enquanto a sala estiver ativa.
- O Supabase autentica os participantes anonimamente, controla a participação e encaminha a sinalização pelos canais privados. Cada espectador recebe a mídia diretamente do anfitrião por uma conexão WebRTC.
- A sala suporta até quatro conexões simultâneas. O upload do anfitrião cresce com cada espectador. A resolução máxima é 1080p; os perfis de 480p, 720p e 1080p, com 30 ou 60 FPS, são limites e metas de captura. A qualidade efetiva depende da fonte, do navegador e da rede.
- Esta versão usa STUN. Algumas redes corporativas ou combinações de NAT exigem um TURN e podem impedir a conexão direta.
- Salas sem renovação expiram após 90 segundos, inclusive se o navegador fechar antes de enviar o encerramento. Uma limpeza periódica pode remover registros expirados com `delete from flux_private.rooms where expires_at < now();`. Os vínculos de participação são removidos em cascata.

[Captura de tela no Chrome](https://developer.chrome.com/docs/extensions/how-to/web-platform/screen-capture) · [Autenticação anônima no Supabase](https://supabase.com/docs/guides/auth/auth-anonymous) · [Autorização do Realtime](https://supabase.com/docs/guides/realtime/authorization) · [Vite na Vercel](https://vercel.com/docs/frameworks/frontend/vite)
