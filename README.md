# NightShare

Extensão Chrome Manifest V3 para transmitir uma tela, janela ou aba. O anfitrião compartilha um link privado e o espectador assiste pela página web, sem instalar a extensão ou preencher cadastro.

A V2.0.0 é candidata a lançamento. O pacote local e a implantação de homologação estão descritos no [manual de instalação](docs/INSTALLATION.md). Consulte o [relatório de testes](docs/TEST_REPORT.md) para conhecer a cobertura e as verificações pendentes antes da publicação.

## Configuração

1. Crie um projeto Supabase e aplique as [migrações SQL](supabase/migrations/) em ordem. Mantenha o esquema `flux_private` fora dos esquemas expostos pela Data API. Para migrar uma instalação existente, siga a [implantação da Etapa 6](docs/SECURITY.md#implantação).
2. Habilite **Anonymous Sign-Ins** nas configurações de Auth. Em Realtime, desabilite o acesso público aos canais se o projeto for dedicado ao NightShare. A aplicação solicita canais privados em qualquer caso.
3. Copie `.env.example` para `.env` e preencha `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` com o URL e a chave publicável do projeto. Use essas mesmas variáveis na Vercel.
4. Importe este projeto na Vercel. O arquivo `vercel.json` compila e publica somente a página dos espectadores. Em `VITE_VIEWER_URL` no arquivo `.env` local, informe o URL HTTPS publicado. Para desenvolvimento local, use `http://localhost:5173/` e execute `npm run dev`. Com o Vite ativo, `/host.html` também serve para experimentar a interface com captura em localhost.
5. Com Node.js 22.12 ou superior, execute `npm ci` e `npm run build`. Os arquivos saem em `dist/viewer` e `dist/extension`. O Node.js é usado apenas durante o desenvolvimento e a compilação.
6. Abra `chrome://extensions`, ative o modo desenvolvedor e use **Carregar sem compactação** com a pasta `dist/extension`.

## Transmitir e assistir

Clique no ícone do NightShare para abrir o painel do anfitrião. Escolha um perfil e clique em **Escolher fonte e transmitir**. O seletor nativo permite escolher monitor, janela ou aba. Marque o áudio no seletor quando essa opção estiver disponível.

Use **Copiar link** para convidar um espectador. Você pode fechar o popup durante a transmissão. Na página do convite, selecione **Entrar na transmissão**. Se o navegador bloquear a reprodução automática com áudio, use **Reproduzir**. Abra as configurações do espectador para escolher uma qualidade disponibilizada pelo anfitrião. O anfitrião pode finalizar pelo popup ou pelo controle de compartilhamento do Chrome.

## Privacidade e capacidade

O popup **Gerenciar sala** permite configurar senha, vagas, bloqueio de novas entradas e chat. Também é possível trocar o link da mesma transmissão e revogar espectadores individuais ou todos os acessos. Consulte [Segurança](docs/SECURITY.md) e [Privacidade](docs/PRIVACY.md).

- O convite é um código aleatório no fragmento do URL. A sala precisa estar ativa e admitir o espectador conforme senha, vagas e bloqueio definidos pelo anfitrião.
- O Supabase autentica os participantes anonimamente, controla a participação e encaminha a sinalização pelos canais privados. Cada espectador recebe a mídia diretamente do anfitrião por uma conexão WebRTC.
- A sala suporta até quatro conexões simultâneas. O upload do anfitrião cresce com cada espectador. A qualidade efetiva depende da fonte, dos limites configurados, do navegador e da rede.
- Esta versão usa STUN. Algumas redes corporativas ou combinações de NAT exigem um TURN e podem impedir a conexão direta.
- Salas sem renovação expiram após 90 segundos, inclusive se o navegador fechar antes de enviar o encerramento. O agendamento de manutenção da V2 remove salas expiradas e seus vínculos em instalações com `pg_cron`.

## Documentação

[Changelog](CHANGELOG.md) · [Roadmap](ROADMAP.md) · [Arquitetura](docs/ARCHITECTURE.md) · [Identidade visual](docs/BRAND.md) · [Solução de problemas](docs/TROUBLESHOOTING.md)

[Captura de tela no Chrome](https://developer.chrome.com/docs/extensions/how-to/web-platform/screen-capture) · [Autenticação anônima no Supabase](https://supabase.com/docs/guides/auth/auth-anonymous) · [Autorização do Realtime](https://supabase.com/docs/guides/realtime/authorization) · [Vite na Vercel](https://vercel.com/docs/frameworks/frontend/vite)
