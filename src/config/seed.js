const db = require('./database');
const bcrypt = require('bcryptjs');

const seedCategories = () => {
  const dbInstance = db.getDb();
  const categories = [
    { name: 'E-Book', slug: 'e-book', description: 'Buku digital dalam format PDF atau EPUB', image: '' },
    { name: 'Template', slug: 'template', description: 'Template desain dan dokumen', image: '' },
    { name: 'Kursus Online', slug: 'kursus-online', description: 'Akses kursus dan video pembelajaran', image: '' },
    { name: 'Software', slug: 'software', description: 'Software dan aplikasi digital', image: '' },
    { name: 'Lainnya', slug: 'lainnya', description: 'Produk digital lainnya', image: '' },
  ];

  const insert = dbInstance.prepare(`
    INSERT OR IGNORE INTO categories (name, slug, description, image)
    VALUES (?, ?, ?, ?)
  `);

  for (const cat of categories) {
    insert.run(cat.name, cat.slug, cat.description, cat.image);
  }

  console.log('Categories seeded');
};

const seedProducts = () => {
  const dbInstance = db.getDb();
  
  // Get categories
  const categories = dbInstance.prepare('SELECT * FROM categories').all();
  const catMap = {};
  categories.forEach(c => catMap[c.slug] = c.id);

  const products = [
    {
      name: 'E-Book: Belajar JavaScript Modern',
      slug: 'belajar-javascript-modern',
      description: 'Buku lengkap untuk belajar JavaScript dari nol hingga mahir. Materi mencakup ES6+, async/await, dan praktik terbaik.',
      price: 99000,
      category_id: catMap['e-book'],
      stock: 999,
      status: 'active',
      is_featured: 1,
      specifications: 'Format: PDF\nHalaman: 350\nBahasa: Indonesia',
    },
    {
      name: 'Template Website Portofolio',
      slug: 'template-website-portofolio',
      description: 'Template website portofolio profesional dengan desain modern dan responsif.',
      price: 149000,
      category_id: catMap['template'],
      stock: 999,
      status: 'active',
      is_featured: 1,
      specifications: 'Format: HTML/CSS/JS\nFitur: Responsif, Dark Mode',
    },
    {
      name: 'Kursus: Fullstack Web Development',
      slug: 'kursus-fullstack-web-development',
      description: 'Kursus lengkap fullstack web development dengan Node.js, React, dan database.',
      price: 499000,
      category_id: catMap['kursus-online'],
      stock: 999,
      status: 'active',
      is_featured: 1,
      specifications: 'Durasi: 40 jam video\nMateri: 120+ video\nSertifikat: Ya',
    },
    {
      name: 'Plugin WordPress SEO Toolkit',
      slug: 'plugin-wordpress-seo-toolkit',
      description: 'Paket plugin WordPress untuk optimasi SEO website Anda.',
      price: 199000,
      category_id: catMap['software'],
      stock: 999,
      status: 'active',
      is_featured: 0,
      specifications: 'Format: ZIP\nKompatibel: WP 5.0+',
    },
    {
      name: 'E-Book: Panduan Digital Marketing',
      slug: 'panduan-digital-marketing',
      description: 'Panduan lengkap digital marketing untuk pemula.',
      price: 79000,
      category_id: catMap['e-book'],
      stock: 999,
      status: 'active',
      is_featured: 0,
      specifications: 'Format: PDF\nHalaman: 200',
    },
    {
      name: 'Template Presentasi Bisnis',
      slug: 'template-presentasi-bisnis',
      description: 'Koleksi template presentasi profesional untuk kebutuhan bisnis.',
      price: 129000,
      category_id: catMap['template'],
      stock: 999,
      status: 'active',
      is_featured: 0,
      specifications: 'Format: PPTX\nJumlah: 50+ template',
    },
  ];

  const insert = dbInstance.prepare(`
    INSERT OR IGNORE INTO products (name, slug, description, price, category_id, stock, status, is_featured, specifications)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const product of products) {
    insert.run(
      product.name,
      product.slug,
      product.description,
      product.price,
      product.category_id,
      product.stock,
      product.status,
      product.is_featured,
      product.specifications
    );
  }

  console.log('Products seeded');
};

const run = async () => {
  try {
    await db.initialize();
    seedCategories();
    seedProducts();
    console.log('Seeding completed successfully!');
    process.exit(0);
  } catch (error) {
    console.error('Seeding failed:', error);
    process.exit(1);
  }
};

run();
