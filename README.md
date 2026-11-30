# La Perrera

<img width="1080" height="720" alt="cuadro" src="https://github.com/user-attachments/assets/27d9b214-54c7-47d4-87c2-f3acc1d5659b" />

Abre https://la-perrera.vercel.app para llevar la cuenta de las fichas durante una partida con cartas físicas. Una persona crea la mesa y comparte el código de seis caracteres. Cada jugador entra desde su navegador y registra sus aportaciones. Quien creó la mesa entrega el pozo al ganador.

## Publicación en Vercel

Usa la carpeta que contiene package.json como raíz del proyecto. La web está en public/ y la función compartida en api/mesa.js. Conecta un almacén privado de Vercel Blob al proyecto antes de desplegar para que la función reciba BLOB_READ_WRITE_TOKEN. Cada mesa se guarda en un archivo privado y las escrituras utilizan el ETag para controlar aportaciones simultáneas. La página consulta el estado cada cinco segundos mientras está visible. El uso está sujeto a las cuotas del plan Hobby.

En Jugadores, el anfitrión puede usar «Ordenar asientos» para indicar quién está a la izquierda de cada persona. El primer asiento de la lista es el suyo y tras el último se vuelve al primero. «Pasar turno» mantiene al jugador en la mano. «No entrar en esta mano» salta su asiento hasta la siguiente mano y conserva en el pozo las aportaciones anteriores. El anfitrión entrega el pozo a un participante o, si está vacío, pulsa «Iniciar otra mano».

## Texas Hold’em sin límite con cartas físicas

Con el pozo vacío, el anfitrión ordena los asientos hacia la izquierda, elige las dos ciegas e inicia la mano de Texas. Las ciegas se descuentan del saldo y el botón rota entre manos. Cada jugador usa su celular para pasar o igualar, subir, retirarse o ir all-in con su saldo exacto. Las recargas se hacen entre manos y quien llega durante una mano espera a la siguiente.

La mesa lleva las apuestas de preflop, flop, turn y river. Repartan las cartas físicas correspondientes a cada etapa. Si ya no hay más apuestas posibles por all-in, completen las cartas comunitarias y muestren las manos. El anfitrión marca quién ganó cada pozo, incluyendo todos los ganadores en caso de empate. La mesa limita los candidatos según lo aportado y distribuye las fichas.
