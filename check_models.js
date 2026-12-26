const axios = require('axios');
require('dotenv').config();

const key = process.env.GEMINI_API_KEY;
if (!key) {
  console.error('Set GEMINI_API_KEY in your local .env file before checking Gemini models.');
  process.exit(1);
}

axios.get(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`)
  .then(res => {
      console.log(res.data.models.map(m => m.name).join('\n'));
  })
  .catch(err => {
      console.error(err.response?.data?.error?.message || err.message);
      process.exitCode = 1;
  });
