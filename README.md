# 💻 RepoDecode — AI Codebase Intelligence

> **Decode. Understand. Build.**  
> An AI-powered codebase intelligence platform for understanding, visualizing, debugging and refactoring software repositories.

**Live Application:** [https://repodecode.vercel.app/](https://repodecode.vercel.app/) · **GitHub:** [https://github.com/Prajin2k/RepoDecode](https://github.com/Prajin2k/RepoDecode)

![React](https://img.shields.io/badge/Frontend-React-blue)
![Node.js](https://img.shields.io/badge/Backend-Node.js-success)
![MongoDB](https://img.shields.io/badge/Database-MongoDB_Atlas-green)
![Groq](https://img.shields.io/badge/AI-Groq-orange)
![Gemini](https://img.shields.io/badge/Embeddings-Google_Gemini-purple)

---

# 📖 Overview

RepoDecode is a full-stack AI codebase intelligence platform that enables developers to explore and understand software projects more efficiently. It indexes source code, generates vector embeddings via Google Gemini, retrieves relevant context using a native Node.js Retrieval-Augmented Generation (RAG) pipeline backed by MongoDB Atlas, and answers development-related questions using Groq LLMs.

The platform also visualizes repository workflows, dependency relationships, and project architecture, making onboarding and maintenance significantly easier.

---

# ✨ Features

- 🤖 AI-powered Code Assistant
- 📂 Repository Indexing
- 🔍 Semantic Code Search
- 🧠 Retrieval-Augmented Generation (RAG)
- 💬 AI Chat with Codebase
- 🏗️ Workflow Diagram Generation
- 🔗 Dependency Graph Visualization
- 🐞 AI-assisted Bug Detection
- ✏️ Intelligent Code Suggestions
- 📄 Repository File Management
- 🔐 Secure User Authentication
- ⚡ Fast Vector-based Retrieval

---

# 🛠️ Tech Stack

## Frontend

- React.js
- Bootstrap
- React Flow
- Axios

## Backend

- Node.js
- Express.js
- JWT Authentication
- REST APIs

## AI & Machine Learning

- Python
- LangChain
- Hugging Face Embeddings
- Groq LLM
- Retrieval-Augmented Generation (RAG)

## Database

- MongoDB
- ChromaDB (Vector Database)

---

# 🏗️ System Architecture

```
Repository
      │
      ▼
Code Parser
      │
      ▼
Embedding Generator
      │
      ▼
Vector Database
      │
      ▼
Retriever
      │
      ▼
Large Language Model
      │
      ▼
AI Response
```

---

# 📂 Project Structure

```
AI-CodeBase-Assistant

│
├── frontend/
│
├── backend/
│   ├── controllers/
│   ├── middleware/
│   ├── models/
│   ├── routes/
│   ├── services/
│   ├── config/
│   └── server.js
│
├── ai/
│   ├── rag_service.py
│   ├── embedding.py
│   └── indexer.py
│
└── README.md
```

---

# 🚀 Installation

## Clone Repository

```bash
git clone https://github.com/Prajin2k/CodeBase_assistant.git
```

---

## Install Frontend

```bash
cd frontend
npm install
```

---

## Install Backend

```bash
cd backend
npm install
```

---

## Install Python Dependencies

```bash
pip install -r requirements.txt
```

---

## Environment Variables

Create a `.env` file inside the backend folder.

```env
MONGODB_URI=Your MongoDB URI
JWT_SECRET=Your Secret
GROQ_API_KEY=Your API Key
```

---

## Start Backend

```bash
npm run dev
```

---

## Start Frontend

```bash
npm start
```

---

## Run AI Services

```bash
python rag_service.py
```

---

# 📸 Screenshots

Add screenshots of:

- Login Page
- Dashboard
- Repository Upload
- Workflow Diagram
- Dependency Graph
- AI Chat
- Code Explanation
- Bug Detection

---

# 🎯 Learning Outcomes

This project strengthened my understanding of:

- Retrieval-Augmented Generation (RAG)
- Large Language Models
- Vector Databases
- LangChain
- AI-assisted Software Engineering
- MERN Stack Development
- REST API Design
- Authentication & Authorization
- Repository Analysis
- Full Stack Development

---

# 🚀 Future Improvements

- Multi-language Code Support
- GitHub Repository Import
- Automatic Repository Indexing
- AI Code Review
- Pull Request Analysis
- Team Collaboration
- Cloud Deployment
- Multi-agent Architecture

---

# 👨‍💻 Author

Built by **Prajin M** — Software & AI Developer

- **Portfolio:** [https://prajindev.vercel.app/](https://prajindev.vercel.app/)
- **GitHub:** [https://github.com/Prajin2k](https://github.com/Prajin2k)
- **LinkedIn:** [https://www.linkedin.com/in/prajin2k/](https://www.linkedin.com/in/prajin2k/)

---

# ⭐ Support

If you found this project useful, consider giving it a ⭐ on GitHub.
