package ajustes

import "errors"

// Motor applies, undoes and reads the tweaks of its catalog.
type Motor struct {
	Reg      Registro
	Svc      Servicos
	Pot      Energia
	Arm      Armazem
	Catalogo []Ajuste
	// Protegido says whether a service must never be touched. Nil means every service is protected (the engine fails closed).
	Protegido func(nomeDoServico string) bool
}

func (m Motor) achar(id string) (Ajuste, error) {
	for _, a := range m.Catalogo {
		if a.ID == id {
			return a, nil
		}
	}
	return Ajuste{}, ErrForaDoCatalogo
}

// conferir refuses a tweak that would touch a protected service, before anything is read or written.
func (m Motor) conferir(a Ajuste) error {
	for _, op := range a.Operacoes {
		if op.Tipo == OpServico && (m.Protegido == nil || m.Protegido(op.Nome)) {
			return ErrProtegido
		}
	}
	return nil
}

// anterior reads what the machine has now for one operation.
func (m Motor) anterior(op Operacao) (Anterior, error) {
	switch op.Tipo {
	case OpRegistro:
		v, existe, err := m.Reg.Ler(op.Chave, op.Nome)
		return Anterior{Existia: existe, Valor: v}, err
	case OpServico:
		i, existe, err := m.Svc.Inicio(op.Nome)
		return Anterior{Existia: existe, Inicio: i}, err
	case OpHibernacao:
		h, err := m.Pot.Hibernacao()
		return Anterior{Existia: true, Hibernacao: h}, err
	}
	return Anterior{}, ErrForaDoCatalogo
}

// aplicarOp applies one operation. A service that does not exist was recorded as such and is skipped.
func (m Motor) aplicarOp(op Operacao, ant Anterior) error {
	switch op.Tipo {
	case OpRegistro:
		return m.Reg.Gravar(op.Chave, op.Nome, op.Aplicar)
	case OpServico:
		if !ant.Existia {
			return nil
		}
		if err := m.Svc.DefinirInicio(op.Nome, op.InicioAplicar); err != nil {
			return err
		}
		if op.InicioAplicar == InicioDesabilitado {
			return m.Svc.Parar(op.Nome)
		}
		return nil
	case OpHibernacao:
		return m.Pot.DefinirHibernacao(op.Hibernar)
	}
	return ErrForaDoCatalogo
}

// restaurarOp puts back what was there (ant), or the default of Windows when nothing was kept (temAnterior false).
func (m Motor) restaurarOp(op Operacao, ant Anterior, temAnterior bool) error {
	switch op.Tipo {
	case OpRegistro:
		if temAnterior {
			if ant.Existia {
				return m.Reg.Gravar(op.Chave, op.Nome, ant.Valor)
			}
			return m.Reg.Remover(op.Chave, op.Nome)
		}
		if op.PadraoRemover {
			return m.Reg.Remover(op.Chave, op.Nome)
		}
		return m.Reg.Gravar(op.Chave, op.Nome, op.Padrao)
	case OpServico:
		inicio := op.InicioPadrao
		if temAnterior {
			if !ant.Existia {
				return nil
			}
			inicio = ant.Inicio
		} else if _, existe, err := m.Svc.Inicio(op.Nome); err != nil {
			return err
		} else if !existe {
			return nil
		}
		if err := m.Svc.DefinirInicio(op.Nome, inicio); err != nil {
			return err
		}
		if inicio.iniciaSozinho() {
			return m.Svc.Iniciar(op.Nome)
		}
		return nil
	case OpHibernacao:
		ligada := !op.Hibernar
		if temAnterior {
			ligada = ant.Hibernacao
		}
		return m.Pot.DefinirHibernacao(ligada)
	}
	return ErrForaDoCatalogo
}

// Aplicar applies a tweak. The previous values are kept BEFORE anything is written (and never replaced by a second apply), so the undo
// always returns to what the machine had. If an operation fails, the ones already done are undone and the error is returned.
func (m Motor) Aplicar(id string) (Estado, error) {
	a, err := m.achar(id)
	if err != nil {
		return EstadoDesconhecido, err
	}
	if err := m.conferir(a); err != nil {
		return EstadoDesconhecido, err
	}
	guardados, err := m.Arm.Carregar()
	if err != nil {
		return EstadoDesconhecido, err
	}
	antes, jaGuardado := guardados[id]
	if jaGuardado && len(antes) != len(a.Operacoes) {
		jaGuardado = false // kept by another version of the catalog: read the machine again instead of indexing past the end
	}
	if !jaGuardado {
		antes = make([]Anterior, len(a.Operacoes))
		algum := false
		for i, op := range a.Operacoes {
			ant, err := m.anterior(op)
			if err != nil {
				return EstadoDesconhecido, err
			}
			antes[i] = ant
			if ant.Existia || op.Tipo != OpServico {
				algum = true
			}
		}
		if !algum {
			return EstadoDesconhecido, ErrNaoSeAplica
		}
		guardados[id] = antes
		if err := m.Arm.Salvar(guardados); err != nil {
			return EstadoDesconhecido, err
		}
	}
	for i, op := range a.Operacoes {
		if err := m.aplicarOp(op, antes[i]); err != nil {
			for j := i - 1; j >= 0; j-- {
				_ = m.restaurarOp(a.Operacoes[j], antes[j], true)
			}
			if !jaGuardado {
				delete(guardados, id)
				_ = m.Arm.Salvar(guardados)
			}
			return EstadoDesconhecido, err
		}
	}
	return m.Ler(id)
}

// Desfazer returns a tweak to what the machine had before (or to the default of Windows when nothing was kept) and forgets the kept values.
func (m Motor) Desfazer(id string) (Estado, error) {
	a, err := m.achar(id)
	if err != nil {
		return EstadoDesconhecido, err
	}
	if err := m.conferir(a); err != nil {
		return EstadoDesconhecido, err
	}
	guardados, err := m.Arm.Carregar()
	if err != nil {
		return EstadoDesconhecido, err
	}
	antes, tem := guardados[id]
	if tem && len(antes) != len(a.Operacoes) {
		tem = false // kept by another version of the catalog: use the defaults
	}
	var falha error
	for i := len(a.Operacoes) - 1; i >= 0; i-- {
		var ant Anterior
		if tem {
			ant = antes[i]
		}
		if err := m.restaurarOp(a.Operacoes[i], ant, tem); err != nil && falha == nil {
			falha = err
		}
	}
	if falha != nil {
		return EstadoDesconhecido, falha
	}
	if _, ok := guardados[id]; ok {
		delete(guardados, id)
		if err := m.Arm.Salvar(guardados); err != nil {
			return EstadoDesconhecido, err
		}
	}
	return m.Ler(id)
}

// Ler says whether the tweak is applied: every operation that exists on the machine has the applied value (aplicado), none has it
// (nao_aplicado), some have it (parcial), or it could not be read (desconhecido). It changes nothing.
func (m Motor) Ler(id string) (Estado, error) {
	a, err := m.achar(id)
	if err != nil {
		return EstadoDesconhecido, err
	}
	total, aplicados := 0, 0
	for _, op := range a.Operacoes {
		switch op.Tipo {
		case OpRegistro:
			v, existe, err := m.Reg.Ler(op.Chave, op.Nome)
			if err != nil {
				return EstadoDesconhecido, nil
			}
			total++
			if existe && v == op.Aplicar {
				aplicados++
			}
		case OpServico:
			i, existe, err := m.Svc.Inicio(op.Nome)
			if err != nil {
				return EstadoDesconhecido, nil
			}
			if !existe {
				continue
			}
			total++
			if i == op.InicioAplicar {
				aplicados++
			}
		case OpHibernacao:
			h, err := m.Pot.Hibernacao()
			if err != nil {
				return EstadoDesconhecido, nil
			}
			total++
			if h == op.Hibernar {
				aplicados++
			}
		default:
			return EstadoDesconhecido, errors.New("operação desconhecida")
		}
	}
	switch {
	case total == 0:
		return EstadoDesconhecido, nil
	case aplicados == total:
		return EstadoAplicado, nil
	case aplicados == 0:
		return EstadoNaoAplicado, nil
	}
	return EstadoParcial, nil
}

// LerTodos reads every tweak of the catalog.
func (m Motor) LerTodos() map[string]Estado {
	r := make(map[string]Estado, len(m.Catalogo))
	for _, a := range m.Catalogo {
		e, err := m.Ler(a.ID)
		if err != nil {
			e = EstadoDesconhecido
		}
		r[a.ID] = e
	}
	return r
}
