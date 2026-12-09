# NightShare — etapa 1
- [x] Popup sem aba de prévia; captura em documento offscreen.
- [x] Seleção explícita de aba, janela ou tela pelo navegador.
- [x] Uma sala ativa por instância da extensão, link reutilizado ao trocar fonte.
- [x] Áudio da fonte habilitado por padrão, sem captura de microfone.
- [x] Estado, duração, contagem de conexões e botão de copiar/encerrar.
- [x] Badge LIVE no ícone da extensão.
- [ ] Validar no navegador a captura com áudio de aba, troca de fonte, popup fechado, cancelamento, encerramento e reconexão.
- [ ] Validar áudio de janela/tela conforme suporte da plataforma.
- A barra nativa de segurança continua sob controle do navegador.
- A qualidade do vídeo é selecionada antes de iniciar. As opções de áudio são aplicadas ao selecionar/trocar a fonte.
- O viewer e o banco não foram modificados nesta etapa.

## Teste
1. npm ci; npm run build:extension (preservar .env existente).
2. Recarregar dist/extension em chrome://extensions.
3. Escolher uma aba com áudio e confirmar compartilhamento de áudio.
4. Fechar o popup, abrir o link em outro navegador e confirmar áudio/vídeo.
5. Reabrir popup, copiar link, trocar de fonte e conferir que o mesmo link continua válido.
6. Cancelar uma troca e confirmar que a transmissão anterior continua.
7. Encerrar pelo popup ou pelo controle nativo e verificar badge e viewer.
