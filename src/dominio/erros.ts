/** Erro causado por entrada inválida; a mensagem já está pronta para o usuário. */
export class ErroEntrada extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = 'ErroEntrada';
  }
}
