// I want express framework to work with node to provide to the client my needs. So I require this dependency.
const express = require('express');
// Create a new application of express
const app = express();
// Expose public as static content
app.use(express.static('public'));
// Expose three.js to the browser. Modern three.js is distributed as ES modules, every example loads it
// through an import map: "three" -> /vendor/three/three.module.js and "three/addons/" -> /vendor/three/addons/
app.use('/vendor/three/addons', express.static('node_modules/three/examples/jsm'));
app.use('/vendor/three', express.static('node_modules/three/build'));

// Start listening to the port 3000
app.listen(3000, () => {
    console.log('Listening on http://localhost:3000');
});
