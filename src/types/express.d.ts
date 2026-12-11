declare global {
  namespace Express {
    interface Request {
      /**
       * Usuario autenticado, lo rellena `requireAuth` después de validar el JWT.
       *
       * Es opcional a nivel de tipos porque Express no puede saber qué rutas
       * pasan por el middleware. En una ruta protegida hay que comprobarlo o
       * usar el helper correspondiente.
       */
      user?: {
        id: string;
        /** Correo de la cuenta; `requireAuth` lo adjunta para aplicar las reglas de cuentas demo. */
        email?: string;
      };
    }
  }
}

export {};
