const port = Number(process.env.PORT || 3100);
const apiKey = process.env.API_KEY;

if (!apiKey) {
  console.error('Falta API_KEY. Ejecuta npm run setup antes de iniciar la API.');
  process.exitCode = 1;
} else {
  try {
    const response = await fetch('http://127.0.0.1:' + port + '/v1/groups', {
      headers: {'X-API-Key': apiKey}, redirect: 'error', signal: AbortSignal.timeout(35000)
    });
    const result = await response.json();
    if (!response.ok) {
      console.error(response.status === 503 ? 'Vincula WhatsApp y espera a que esté listo.' : 'Error HTTP ' + response.status);
      process.exitCode = 1;
    } else if (result.groups.length === 0) {
      console.log('La cuenta vinculada no tiene grupos visibles.');
    } else {
      console.table(result.groups.map(group => ({
        Nombre: group.name.replace(/[\p{Cc}\p{Cf}]/gu, ''), groupId: group.id, SoloLectura: group.readOnly
      })));
    }
  } catch {
    console.error('No se pudo consultar la API local. Revisa PORT y que npm start siga activo.');
    process.exitCode = 1;
  }
}
