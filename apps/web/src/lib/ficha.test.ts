import type { FichaCliente, PropostaDaImportacao } from '@glpi/shared';
import { describe, expect, it } from 'vitest';
import {
  fichaParaForm,
  formParaEntrada,
  novoAtivo,
  novoContato,
  novoExtra,
  propostaParaForm,
} from './ficha';

const ficha: FichaCliente = {
  atualizadoEm: '2026-11-07T12:00:00.000Z',
  cadastro: { razaoSocial: 'Hospital A', nomeFantasia: null, cnpj: null, endereco: null },
  geral: {
    inscricaoEstadual: 'ISENTO',
    telefonePrincipal: null,
    horarioFuncionamento: null,
    dataCadastro: '2026-10-13',
    tecnicoResponsavel: 'Cristiano',
  },
  contatos: [
    {
      id: 'c1',
      funcao: 'Dono',
      nome: 'Ana',
      email: null,
      telefone: null,
      extras: [{ id: 'e1', rotulo: 'Obs', secreto: false, valor: 'x', temValor: true }],
    },
  ],
  ativos: [
    {
      id: 'a1',
      tipo: 'roteador',
      nome: 'R1',
      marcaModelo: null,
      ipAcesso: '192.168.0.1',
      usuario: 'admin',
      temSenha: true,
      observacoes: null,
      unidadeId: 'u1',
      setorId: 's1',
      extras: [{ id: 'e2', rotulo: 'Wi-Fi', secreto: true, valor: null, temValor: true }],
    },
    {
      id: 'a2',
      tipo: 'switch',
      nome: null,
      marcaModelo: null,
      ipAcesso: null,
      usuario: null,
      temSenha: false,
      observacoes: null,
      unidadeId: null,
      setorId: null,
      extras: [],
    },
  ],
  extras: [{ id: 'e3', rotulo: 'Suporte', secreto: false, valor: '10315', temValor: true }],
  podeVerSenhas: true,
  podeEditar: true,
};

describe('a ficha no formulário', () => {
  it('ler e salvar sem mexer mantém os ids e NÃO manda nenhuma senha (nem valor de campo secreto)', () => {
    const e = formParaEntrada(fichaParaForm(ficha), ficha.atualizadoEm);
    expect(e.atualizadoEm).toBe('2026-11-07T12:00:00.000Z');
    expect(e.contatos?.[0]).toMatchObject({ id: 'c1', funcao: 'Dono', nome: 'Ana' });
    expect(e.ativos?.[0]).toMatchObject({ id: 'a1', tipo: 'roteador', ipAcesso: '192.168.0.1' });
    expect(e.ativos?.[0] && 'senha' in e.ativos[0]).toBe(false);
    const secreto = e.ativos?.[0]?.extras?.[0];
    expect(secreto).toMatchObject({ id: 'e2', rotulo: 'Wi-Fi', secreto: true });
    expect(secreto && 'valor' in secreto).toBe(false);
    expect(e.extras?.[0]).toMatchObject({ id: 'e3', valor: '10315' });
  });

  it('trocar, apagar e digitar uma senha viram texto, null e texto', () => {
    const f = fichaParaForm(ficha);
    const [a1, a2] = f.ativos;
    if (!a1 || !a2) throw new Error('sem ativos');
    a1.senha = { modo: 'definir', texto: 'nova' };
    a2.senha = { modo: 'apagar' };
    const wifi = a1.extras[0];
    if (!wifi) throw new Error('sem campo');
    wifi.senha = { modo: 'definir', texto: 'wifi-novo' };
    const e = formParaEntrada(f, ficha.atualizadoEm);
    expect(e.ativos?.[0]?.senha).toBe('nova');
    expect(e.ativos?.[1]?.senha).toBeNull();
    expect(e.ativos?.[0]?.extras?.[0]?.valor).toBe('wifi-novo');
  });

  it('item novo não leva id; o segundo roteador entra na lista; a data vazia vira null', () => {
    const f = fichaParaForm(ficha);
    f.geral.dataCadastro = '';
    f.ativos.push(novoAtivo('roteador'));
    f.contatos.push(novoContato());
    f.extras.push(novoExtra());
    const e = formParaEntrada(f, ficha.atualizadoEm);
    expect(e.geral.dataCadastro).toBeNull();
    expect(e.ativos).toHaveLength(3);
    expect(e.ativos?.[2] && 'id' in e.ativos[2]).toBe(false);
    expect(e.contatos?.[1] && 'id' in e.contatos[1]).toBe(false);
    expect(e.extras?.[1] && 'id' in e.extras[1]).toBe(false);
  });

  it('o local do equipamento (unidade e setor) vai e volta; vazio vira null e o setor some sem unidade', () => {
    const f = fichaParaForm(ficha);
    expect(f.ativos[0]).toMatchObject({ unidadeId: 'u1', setorId: 's1' });
    expect(f.ativos[1]).toMatchObject({ unidadeId: '', setorId: '' });
    const e = formParaEntrada(f, ficha.atualizadoEm);
    expect(e.ativos?.[0]).toMatchObject({ unidadeId: 'u1', setorId: 's1' });
    // Always sent, even empty: null clears the place.
    expect(e.ativos?.[1]).toMatchObject({ unidadeId: null, setorId: null });
    const sem = fichaParaForm(ficha);
    const a0 = sem.ativos[0];
    if (!a0) throw new Error('sem ativo');
    a0.unidadeId = '';
    a0.setorId = 's1'; // a leftover sector must not travel without its unit
    expect(formParaEntrada(sem, ficha.atualizadoEm).ativos?.[0]).toMatchObject({
      unidadeId: null,
      setorId: null,
    });
  });

  it('as chaves locais dos itens novos são diferentes', () => {
    expect(novoAtivo('switch').chave).not.toBe(novoAtivo('switch').chave);
  });

  it('um campo extra novo e secreto leva o valor como senha', () => {
    const f = fichaParaForm(ficha);
    const x = novoExtra();
    x.rotulo = 'PIN';
    x.secreto = true;
    x.senha = { modo: 'definir', texto: '1234' };
    f.extras.push(x);
    const e = formParaEntrada(f, ficha.atualizadoEm);
    expect(e.extras?.[1]).toMatchObject({ rotulo: 'PIN', secreto: true, valor: '1234' });
  });
});

describe('a proposta de importação no formulário', () => {
  const proposta = {
    ficha: {
      geral: {
        inscricaoEstadual: 'NOVA',
        telefonePrincipal: null,
        horarioFuncionamento: null,
        dataCadastro: null,
        tecnicoResponsavel: null,
      },
      contatos: [],
      ativos: [
        {
          id: 'a1',
          tipo: 'roteador',
          nome: 'R1',
          marcaModelo: null,
          ipAcesso: null,
          usuario: null,
          senha: 'da-planilha',
          observacoes: null,
          extras: [],
        },
        {
          tipo: 'switch',
          nome: 'Novo',
          marcaModelo: null,
          ipAcesso: null,
          usuario: null,
          observacoes: null,
          extras: [],
        },
      ],
      extras: [],
    },
    avisos: ['aviso'],
  } as unknown as PropostaDaImportacao;

  it('troca o conteúdo, marca a senha da planilha para gravar e sabe quem já tinha senha', () => {
    const f = propostaParaForm(proposta, ficha);
    expect(f.geral.inscricaoEstadual).toBe('NOVA');
    expect(f.contatos).toEqual([]);
    expect(f.ativos[0]).toMatchObject({
      id: 'a1',
      temSenha: true,
      senha: { modo: 'definir', texto: 'da-planilha' },
    });
    expect(f.ativos[1]).toMatchObject({ nome: 'Novo', temSenha: false, senha: { modo: 'manter' } });
    // The proposal does not carry the place (the spreadsheet has none): who was already somewhere keeps it, a new one has none.
    expect(f.ativos[0]).toMatchObject({ unidadeId: 'u1', setorId: 's1' });
    expect(f.ativos[1]).toMatchObject({ unidadeId: '', setorId: '' });
    expect(f.ativos[1]?.id).toBeUndefined();
  });
});
