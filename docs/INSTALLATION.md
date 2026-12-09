# Instalação e publicação

## Compilar

1. Use Node.js 22.12 ou superior e execute **npm ci**.
2. Copie **.env.example** para **.env**. Configure a URL do Supabase, uma chave publicável ou anon legada e o endereço HTTPS do site do espectador. Use um projeto Supabase separado para homologação.
3. Execute **npm test**, **npm run build** e **npm run verify:dist**. O site sai em **dist/viewer** e a extensão em **dist/extension**.
4. No Windows, execute **powershell -ExecutionPolicy Bypass -File scripts/package-extension.ps1** para gerar **dist/NightShare-v2.0.0-extension.zip** e mostrar seu SHA-256.

O ZIP é o pacote de distribuição. Extraia-o em uma pasta que você possa manter, abra **chrome://extensions**, habilite **Modo do desenvolvedor** e escolha **Carregar sem compactação** apontando para a pasta que contém **manifest.json**. Para compilar de novo, recarregue a extensão no navegador.

## Homologar

1. Vincule o CLI Supabase somente ao projeto de homologação. Confirme o ambiente com **supabase migration list** e revise **supabase db push --dry-run** antes de aplicar as alterações com **supabase db push**. Siga [Segurança](SECURITY.md#implantação) para verificar o histórico, os esquemas, a autenticação anônima e a configuração de Realtime.
2. Configure as variáveis **VITE_SUPABASE_URL** e **VITE_SUPABASE_PUBLISHABLE_KEY** no ambiente **Preview** da Vercel. Este repositório usa **npm run build:viewer** com saída **dist/viewer**. Use a URL HTTPS do preview em **VITE_VIEWER_URL** ao compilar a extensão de homologação.
3. Mantenha a CSP em **vercel.json** alinhada ao domínio do Supabase. Ela inclui os domínios padrão **supabase.co**. Para um domínio personalizado, adicione apenas as origens HTTPS e WSS necessárias. Confirme **Referrer-Policy: no-referrer** e **X-Robots-Tag: noindex, nofollow** após publicar o preview.
4. Faça uma transmissão de teste entre a extensão e a página pública, em perfis separados. Verifique aba com áudio, janela, monitor, cancelamento, troca de fonte com o mesmo convite, senha, revogação, chat, reconexão e encerramento. A etapa precisa usar o Realtime e as políticas do projeto de homologação.

Convites usam **#** no fragmento da URL, sem incluir a senha. O endereço do preview também deve estar acessível para o espectador que participar da validação. Se o preview estiver protegido pelo login da Vercel, use avaliadores autorizados ou um endereço de homologação apropriado.

## Promover

A V2 altera o protocolo de sinalização. A atualização do banco e dos dois clientes precisa ser coordenada. Antes de tocar em produção, confira a lista de migrations e reconcilie o histórico quando a criação inicial tiver sido executada pelo SQL Editor. Revise a configuração anterior e prepare backup compatível com o plano e procedimento de retorno. Aguarde aprovação explícita dos testes críticos e da janela de publicação. Encerre as salas da versão anterior antes do corte.

Apenas após aprovação, publique os artefatos verificados e crie a release no GitHub. Preserve o ZIP e o checksum da versão anterior. Voltar só o site após uma mudança no banco pode deixar cliente e servidor com protocolos diferentes.
