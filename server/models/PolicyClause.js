const mongoose = require('mongoose');

const policyClauseSchema = new mongoose.Schema(
  {
    policyId: {
      type: String,
      required: true,
      default: 'AUTOCLAIM_OPD_2024',
    },
    clauseNumber: {
      type: String,
      required: true,
      unique: true,
    },
    section: {
      type: String,
      required: true,
    },
    title: {
      type: String,
      required: true,
    },
    content: {
      type: String,
      required: true,
    },
    embedding: {
      type: [Number],
      required: true,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('PolicyClause', policyClauseSchema);
