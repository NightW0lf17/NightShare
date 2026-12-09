# Changelog

## 2.0.0 · Candidata a lançamento

### Produto

- Transmissão privada de tela e áudio com player responsivo, temas, modo cinema, tela cheia, Picture-in-Picture e atalhos.
- Configurações de qualidade, controle individual e estatísticas da captura e da recepção.
- Gerenciamento de salas com senha opcional, vagas, bloqueio, rotação de convites, revogação e chat em memória.
- Identidade visual e ícones NightShare no site e na extensão.

### Correções da auditoria

- O documento offscreen abre o seletor com getDisplayMedia. O caminho anterior chamava desktopCapture no service worker sem a aba exigida pelo Chromium.
- O encerramento do espectador espera o heartbeat em voo antes de liberar a vaga. O anfitrião evita reaplicar configurações de heartbeat desatualizadas.
- O encerramento libera a captura anterior durante uma troca e falhas tardias de envio ICE deixam de derrubar a sessão.
- A compilação usa apenas chaves públicas, define CSP para o site e a extensão e passou a verificar os arquivos distribuídos.
- O SDK do Supabase é carregado na entrada da sala. O popup solicita estatísticas quando a seção está aberta e reutiliza a renderização quando os dados se repetem.

### Implantação

A versão requer as migrations de segurança pendentes e a validação do Supabase Realtime em homologação. Veja [Instalação](docs/INSTALLATION.md) e [Relatório de testes](docs/TEST_REPORT.md).
