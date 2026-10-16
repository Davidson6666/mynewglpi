import { BotaoConvidar } from '@/components/convidar';
import { ConvitesPendentes } from '@/components/convites-pendentes';
import { Cabecalho } from './placeholders';

/** For managers who can invite but not manage users. */
export function Convites() {
  return (
    <>
      <Cabecalho titulo="Convites" acoes={<BotaoConvidar rota="/api/convites" />} />
      <h2 className="mb-2 font-semibold">Pendentes</h2>
      <ConvitesPendentes />
    </>
  );
}
