# Solução de problemas

| Sintoma | Verificação |
| --- | --- |
| Popup diz que a captura ainda não está pronta | Reabra o popup. Verifique se a extensão foi carregada a partir da pasta compilada e concluiu a criação do documento offscreen. |
| Seletor não aparece ou a fonte é recusada | Abra o popup e clique novamente. Use um Chrome desktop compatível. Verifique as permissões nativas de compartilhamento de tela e as políticas do navegador. |
| Fonte aparece sem áudio | Escolha uma aba que esteja reproduzindo som e marque o compartilhamento de áudio se o seletor oferecer essa opção. Em janela ou monitor, a disponibilidade varia conforme navegador e sistema. |
| O anfitrião ouve som duplicado | Confira se a mesma fonte está aberta em mais de uma aba ou dispositivo. O NightShare pede para preservar a reprodução local e não injeta áudio de retorno. |
| Vídeo aparece pausado no espectador | Use **Reproduzir**. O navegador pode bloquear a reprodução inicial com áudio. Confirme o volume e o mudo no player. |
| A resolução recebida ficou abaixo da selecionada | Abra **Estatísticas**. A captura, a resolução enviada, os FPS e o bitrate efetivos podem diferir do perfil por causa do conteúdo, do encoder, da CPU ou da rede. |
| Sala ou convite indisponível | Confirme o endereço e o fragmento. Peça o convite atual ao anfitrião se houver rotação. A sala pode estar bloqueada, cheia ou encerrada. |
| A conexão falha em outra rede | Teste uma rede confiável diferente. WebRTC direto com STUN pode falhar em NAT restritivo ou CGNAT. Esta distribuição não inclui TURN. |
| Serviço de sala indisponível em preview | Confira se o site e a extensão apontam para a mesma homologação, se as migrations e políticas foram aplicadas e se o Supabase está ativo. |
| O Supabase Free foi pausado | Confira o painel do Supabase e siga a opção de restauração. O status ativo do pg_cron, isoladamente, não comprova disponibilidade. |

## Áudio e navegadores testados

Oriente os usuários a verificar a opção de áudio no seletor nativo. A captura pode oferecer opções diferentes para aba, janela e tela, e o suporte também depende do sistema e das permissões. O site do espectador apenas reproduz os tracks negociados. Dispositivos móveis podem limitar volume por JavaScript, tela cheia ou Picture-in-Picture. Consulte [a referência getDisplayMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia) e a matriz de evidências em [Relatório de testes](TEST_REPORT.md).

Contexto útil para diagnóstico: navegador e versão, sistema operacional, tipo de fonte, etapa em que ocorreu o erro e resolução ou FPS exibidos. Compartilhe mensagens resumidas e preserve senhas, convites, tokens e SDP.
