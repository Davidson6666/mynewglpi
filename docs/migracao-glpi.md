# Migração das máquinas do GLPI antigo

Passa os computadores cadastrados no GLPI para o sistema novo, sem instalar nada nas máquinas. O agente completa o cadastro depois.

## O que entra e o que fica para o agente

- **Entra agora:** nome, sistema operacional e etiquetas (tipo da máquina: Notebook ou Desktop; "Servidor"; "Importado do GLPI").
- **Fica para o agente:** serial, IP, usuário, ID do AnyDesk, processador, memória, disco e antivírus. A exportação do GLPI não traz serial, IP nem AnyDesk, e o importador não tem colunas de hardware.
- **Cliente de cada máquina:** vem da coluna **Grupo** do GLPI (a entidade é "EMPRESA" em todas). A tabela `CLIENTES` no começo de `scripts/glpi-para-importacao.mjs` diz qual grupo é qual cliente. Máquina **sem grupo** vai para `AMOR-SAUDE` com a etiqueta **Revisar cliente**: filtre por ela e mude o cliente das que não forem de lá.
- Grupo que não está na tabela: a máquina fica de fora e o conversor avisa.

## Passo a passo

1. No GLPI, em Ativos > Computadores, exporte em CSV com as colunas **Nome, Tipo, Sistema Operativo - Nome, Grupo** (outras são ignoradas).
2. Guarde o arquivo **fora do projeto** (tem dados de clientes), por exemplo `Desktop\migracao-glpi\glpi.csv`.
3. Converta:

   ```
   node scripts/glpi-para-importacao.mjs "C:\Users\david\Desktop\migracao-glpi\glpi.csv" "C:\Users\david\Desktop\migracao-glpi\saida"
   ```

   Ele recusa gravar dentro do projeto e lista os avisos (nomes repetidos, grupos sem cliente).
4. No sistema, em **Importar** (ou Cadastros > Importação), suba **na ordem**: `1-clientes.csv`, `2-unidades.csv`, `3-maquinas.csv`. Em cada uma, confira a prévia e só então confirme. Linha com erro não entra e as demais entram.
5. Depois: corrija a razão social dos clientes (hoje é um nome provisório, sem CNPJ), tire as máquinas que não são de nenhum cliente e ajuste as marcadas com **Revisar cliente**.
6. Para instalar o agente em uma máquina já cadastrada (por exemplo pelo AnyDesk): na ficha dela, gere o código de instalação e use o instalador do pendrive.

## Cuidados

- O importador só **cria**; não atualiza. Rodar de novo a mesma planilha dá erro nas máquinas que têm patrimônio ou serial repetido e **duplica as que não têm**. Por isso: suba cada planilha uma vez.
- Nomes repetidos no mesmo cliente são permitidos pelo banco (o conversor avisa). Na exportação de 2026-10-27, `FARMACIA-01` aparece duas vezes, com discos diferentes.
- Ensaio feito no banco de testes com a exportação real: 5 clientes, 5 unidades, 85 máquinas, 0 erros. O teste `apps/api/test/glpi-conversor.test.ts` usa dados fictícios.
