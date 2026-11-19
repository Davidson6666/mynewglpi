# Ajustes do Windows: guia do técnico (fase 1)

Na ficha da máquina, aba **Ajustes**. Cada ajuste mostra o que faz, o estado (**Aplicado**, **Não aplicado**, **Parcial** ou **Sem leitura**) e, para admin e gestor, os botões **Aplicar** e **Desfazer**. O técnico vê o estado, mas não aplica.

- O computador guarda como estava **antes** de aplicar; **Desfazer** volta exatamente a isso. Aplicar duas vezes não perde o "antes".
- **Ler estado agora** pede à máquina uma leitura (não muda nada). A máquina precisa estar online e as ações remotas ligadas no cliente.
- Um ajuste que pede reinício avisa na tela. Nada reinicia o computador sozinho.
- Se parte do ajuste não existe naquele Windows (ex.: um serviço de outra edição), ele diz "não se aplica" para aquela parte e aplica o resto.

Fase 1 (alcance máquina): histórico de atividades, hibernação, localização, sugestões da Loja, entrega P2P de atualizações, programas do fabricante no boot, apps ao conectar aparelhos e indexação da pesquisa. Ficam **de fora** (decisão do David): desativar BitLocker, aviso de RDP, O&O ShutUp10++, desativar todas as atualizações, login automático, servidor OpenSSH e o envio de amostras do Defender. As próximas fases (ajustes por usuário, remoção de componentes, rede, recursos do Windows, programas) seguem `docs/superpowers/specs/2026-11-19-ajustes-do-windows-design.md`.
