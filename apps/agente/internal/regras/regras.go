// Package regras holds no code, only the tests that read the agent's own source and enforce its
// rules (docs/etapa-5.md): no listening socket, one network door, no way to turn off certificate
// verification, no reading of forbidden data, only the approved dependency. They fail the build when
// someone changes the code in a way that breaks a rule, so a rule cannot be broken by accident.
package regras
