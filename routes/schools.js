const router = require('express').Router();
const School = require('../models/School');

// Registration is public, so only expose active schools and their display names.
router.get('/', async (req, res) => {
  try {
    const schools = await School.find({ isActive: true })
      .select('_id name isActive')
      .sort({ name: 1 });
    res.json({ schools });
  } catch (error) {
    res.status(500).json({ message: 'Error fetching schools' });
  }
});

module.exports = router;
