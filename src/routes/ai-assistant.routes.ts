import { Router } from "express"
import { parseShoppingQuery } from "../services/ai-assistant.service.js"

const aiAssistantRoutes = Router()

aiAssistantRoutes.post("/chat", async (req, res) => {
  const result = await parseShoppingQuery(req.body?.message)

  if (result.status !== 200) {
    res.status(result.status).json({
      success: false,
      message: result.message
    })

    return
  }

  res.status(200).json({
    success: true,
    message: "Shopping query processed successfully.",
    data: {
      filters: result.filters
    }
  })
})

export default aiAssistantRoutes