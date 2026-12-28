// Dedicated loopback listener using the real application, with no refresh writer.
import { app } from '../backend/src/app';
const port = process.env.NBA_5B_SOURCE ? 5318 : 5317;
app.listen(port, '127.0.0.1', () => console.log('Predictions listening on ' + port));
