import './lib/zod-sem-eval';
import './index.css';
import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { roteador } from './rotas';
import { registrarServicoDeCache } from './lib/pwa';
import { iniciarInstalacao } from './lib/instalacao';
import { queryClient } from './lib/sessao';

registrarServicoDeCache();
// Before the first screen: the browser's install offer can come on the login page.
iniciarInstalacao();

const raiz = document.getElementById('root');
if (!raiz) throw new Error('#root not found');

createRoot(raiz).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={roteador} />
    </QueryClientProvider>
  </StrictMode>,
);
