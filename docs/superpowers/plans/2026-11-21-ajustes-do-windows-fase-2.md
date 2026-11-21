# Ajustes do Windows, fase 2 (alternâncias por usuário e mais ajustes da máquina)

**Spec:** `docs/superpowers/specs/2026-11-19-ajustes-do-windows-design.md` (alcance `usuario`, fase 2) e `docs/superpowers/specs/2026-11-21-tela-de-ajustes-como-o-christitus.md` (tela). Aprovado pelo David em 2026-11-21 ("pode seguir com a fase 2").

**Objetivo:** 19 ajustes novos no catálogo: 7 da máquina (telemetria, widgets, tela azul detalhada, entrada detalhada, desfoque da entrada, tela de bloqueio, caminhos longos), 1 misto (apps em segundo plano: política da máquina + chave de cada perfil) e 11 só de preferências de cada pessoa (tema escuro, extensões, ocultos, alinhamento da barra, caixa de pesquisa, visão de tarefas, Bing na pesquisa, "Encerrar tarefa", teclas de aderência, aceleração do mouse, barras de rolagem).

## Decisões

- **Nova operação tipada `OpRegistroUsuario`:** grava um valor (DWORD ou texto) em `HKEY_USERS\<SID>\<chave>` de **cada perfil carregado** (pessoa com a sessão aberta). O executor roda como SYSTEM, então "HKCU" não é dele. O valor anterior é guardado **por perfil** (`Anterior.Perfis`); o desfazer devolve a cada pessoa o que ela tinha.
- **Só perfis carregados.** Nunca carrega nem descarrega hive, nunca cria a chave de um perfil, nunca pede sessões nem **nomes** de usuário (só lista os nomes das subchaves de `HKEY_USERS`, que são SIDs `S-1-5-21-…` ou `S-1-12-1-…`; nunca `.DEFAULT`, `_Classes` nem contas do sistema). Quem não estava com a sessão aberta não é alterado (a tela e o guia dizem isso). Perfil que chegou depois do aplicar não é mexido pelo desfazer; um segundo aplicar completa os perfis novos sem substituir o que já foi guardado.
- **Lista fixa de chaves do usuário** (`ajustes.ChavesDoUsuario`): Themes\Personalize, Explorer\Advanced, Search, BackgroundAccessApplications, Control Panel\Accessibility, Control Panel\Mouse. Nenhuma chave de inicialização de programas (Run, RunOnce, Winlogon, Startup...), travado por teste.
- **Valores conferidos** contra a documentação da Microsoft (políticas e referências de registro); onde a ferramenta de referência difere, a Microsoft vale. Ficam de fora o envio de amostras do Defender (dentro da telemetria) e os itens excluídos de 2026-11-19.
- **Banco:** só 19 linhas em `ajustes_catalogo` (migração 0066); as ações, a tabela de estado e as funções são as da 0065.
- **Tela:** as três colunas do desenho (Essential, Advanced, Customize Preferences) com todos os 27 ajustes; cada id aparece uma vez (teste).
- **Agente 0.27.0** (construído, não publicado).

## Provas

- `internal/ajustes/usuarios_test.go` (motor: perfis, perfil que saiu, perfil novo, segundo aplicar, falha no meio, sem acesso aos perfis), `catalogo_test.go` (ids, valores, chaves), `paridade_test.go` (Go = TypeScript).
- `internal/servico/ajustes_usuarios_windows_test.go`: **registro real** do usuário que roda o teste (grava, lê, remove; recusa perfil não carregado sem criar a chave, chave fora da lista e SID inválido).
- `internal/regras/ajustes_test.go`: o arquivo do usuário só usa `registry.USERS`, só monta caminho pela função que confere SID e chave, só cria chave depois de confirmar o perfil, sem WTS/nomes/`unsafe`/programas.
- API: `ajustes-banco.test.ts` (ids, classe e reinício iguais ao contrato). Web: `ajustes-categorias.test.ts` e os e2e `ajustes*.spec.ts` (celular e desktop).

## Pendências

Prova numa máquina real (um ajuste por vez; o aplicar/desfazer de preferência é visível), `/security-review`, publicar 0.27.0 só depois do falso positivo do Defender. Fases 3 a 6 seguem o desenho.
