# La Perrera

Aplicación para jugar Texas Hold’em con cartas físicas y fichas virtuales. Cada jugador abre la mesa en horizontal desde su navegador. La aplicación controla los turnos, las ciegas, las apuestas y los pozos secundarios.

[Abrir La Perrera](https://la-perrera.vercel.app)

## Cómo jugar

1. Crea una mesa y comparte el código con los jugadores.
2. Ordena los asientos hacia la izquierda, configura las ciegas e inicia la mano.
3. En tu turno puedes pasar, igualar, subir, ir all-in o retirarte. Al mostrar las cartas, el anfitrión selecciona los ganadores de cada pozo.

## Desarrollo local

Necesitas Node.js, npm y acceso a un proyecto Vercel con almacenamiento privado de Vercel Blob. Habilita la variable `BLOB_READ_WRITE_TOKEN` para el entorno Development. Para pruebas, utiliza un almacén separado del de las partidas en producción.

```sh
git clone https://github.com/FrancisJaramilloC/LaPerrera.git
cd LaPerrera
npm ci
npx vercel link
npx vercel env pull .env.local
npx vercel dev
```

Abre la dirección local que indique la terminal. Para probar dos jugadores en un equipo, abre la segunda sesión en una ventana privada.

## Archivos principales

- `public/index.html` y `public/static/mesa.css` definen la vista y los estilos.
- `public/static/mesa.js` controla la interacción, las animaciones y la actualización de la mesa.
- `api/mesa.js` procesa las acciones y guarda las partidas.
- `lib/holdem.js` implementa las reglas de Texas Hold’em y el reparto de pozos.
