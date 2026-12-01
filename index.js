const express = require('express');

const app = express();
const PORT = 3000;

app.set('view engine', 'ejs');
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));

app.get('/', (req, res) => {
  res.send('중고거래 웹사이트 서버가 실행 중입니다.');
});
app.get('/products', (req, res) => {
  const products = [];
  res.render('products', { products });
});
app.listen(PORT, () => {
  console.log(`서버 실행 중: http://localhost:${PORT}`);
});