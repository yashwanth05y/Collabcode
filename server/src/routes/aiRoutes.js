const express = require('express');
const router = express.Router();
const { GoogleGenerativeAI } = require('@google/generative-ai');

function parseEvaluationJson(rawText) {
  let text = (rawText || '').trim();
  if (text.startsWith('```json')) {
    text = text.replace(/^```json/, '').replace(/```$/, '').trim();
  } else if (text.startsWith('```')) {
    text = text.replace(/^```/, '').replace(/```$/, '').trim();
  }

  try {
    return JSON.parse(text);
  } catch {
    const match = text.match(/\{[\s\S]*\}/);
    if (match) {
      return JSON.parse(match[0]);
    }
    throw new Error('AI response was not valid JSON');
  }
}

router.post('/evaluate', async (req, res) => {
  try {
    const { source_code, language, problem_statement } = req.body;

    if (!source_code || !String(source_code).trim()) {
      return res.json({
        report: {
          correctness: 'No code submitted',
          timeComplexity: 'N/A',
          spaceComplexity: 'N/A',
          readability: 'N/A',
          feedback: 'The editor was empty when submitted. Write a solution before submitting for AI evaluation.',
          score: 0
        }
      });
    }

    // Check for API Key securely
    if (!process.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY === 'your_gemini_api_key_here') {
      return res.json({
        report: {
          correctness: 'Pending valid API Key',
          timeComplexity: 'O(N) Expected',
          spaceComplexity: 'O(1) Expected',
          readability: 'Good',
          feedback: 'This is a mocked evaluation report. Please provide a valid GEMINI_API_KEY in server/.env to enable true AI evaluation.',
          score: 0
        }
      });
    }

    const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    const candidateModels = [...new Set([
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-3-flash-preview',
      process.env.GEMINI_MODEL
    ].filter(Boolean))];

    const prompt = `
You are an expert technical interviewer evaluating a candidate's code.

Problem Statement:
${problem_statement || 'General Coding Problem'}

Candidate's Code (${language || 'Unknown'}):
\`\`\`
${source_code}
\`\`\`

Provide a rigorous evaluation of the candidate's solution.
Respond strictly as a pure JSON object with these exact keys:
{
  "correctness": "Brief summary of functional correctness and edge cases",
  "timeComplexity": "Analyzed Big O time complexity",
  "spaceComplexity": "Analyzed Big O space complexity",
  "readability": "Comments on clean code, naming conventions, and structure",
  "feedback": "2-3 sentences of constructive actionable feedback",
  "score": 8
}
Where "score" is an integer from 0 to 10.
`;

    let lastErr = null;
    for (const modelName of candidateModels) {
      try {
        const model = genAI.getGenerativeModel({
          model: modelName,
          generationConfig: {
            responseMimeType: 'application/json',
            maxOutputTokens: 450
          }
        });
        const result = await Promise.race([
          model.generateContent(prompt),
          new Promise((_, reject) => setTimeout(() => reject(new Error('Model timeout')), 8000))
        ]);
        const outputText = result.response.text();
        const reportData = parseEvaluationJson(outputText);
        return res.json({
          report: {
            correctness: reportData.correctness || 'Evaluated',
            timeComplexity: reportData.timeComplexity || 'N/A',
            spaceComplexity: reportData.spaceComplexity || 'N/A',
            readability: reportData.readability || 'N/A',
            feedback: reportData.feedback || 'Evaluation completed.',
            score: Number.isFinite(Number(reportData.score)) ? Number(reportData.score) : 0
          }
        });
      } catch (err) {
        lastErr = err;
        console.warn(`Gemini model ${modelName} failed:`, err.status || err.message);
      }
    }

    throw lastErr || new Error('No Gemini model succeeded');
  } catch (err) {
    console.error('Gemini API Error:', err.message || err);
    res.status(500).json({ error: 'Failed to generate AI evaluation report: ' + (err.message || 'Unknown error') });
  }
});

module.exports = router;
