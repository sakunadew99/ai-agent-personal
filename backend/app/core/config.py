from functools import lru_cache
from decimal import Decimal

from pydantic_settings import BaseSettings, SettingsConfigDict

WEAK_SECRETS = {"", "change-me", "dev-only-change-me", "dev-service-token"}


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=(".env", "../.env"), extra="ignore")

    environment: str = "development"
    database_url: str = "postgresql+psycopg://sakuna:sakuna@localhost:5432/sakuna"
    jwt_secret: str = "dev-only-change-me"
    jwt_algorithm: str = "HS256"
    access_token_minutes: int = 15
    # Sliding sign-in: every refresh issues a new token with a fresh expiry, so you stay signed in while you keep using
    # the app and only need to sign in again after this many days without opening it (or after signing out).
    refresh_token_days: int = 90
    openai_api_key: str = ""
    # Any OpenAI-compatible provider: OpenAI (default), Google Gemini
    # (https://generativelanguage.googleapis.com/v1beta/openai), Groq (https://api.groq.com/openai/v1),
    # OpenRouter (https://openrouter.ai/api/v1), Anthropic (https://api.anthropic.com/v1). Set the model names to match.
    ai_base_url: str = "https://api.openai.com/v1"
    ai_api_key: str = ""                  # falls back to OPENAI_API_KEY
    ai_embeddings: bool = True            # needs 1536-dim embeddings; turn off for providers without them
    # Free Hugging Face Inference (huggingface.co -> Settings -> Access tokens, "read"). Powers FinBERT news tone and
    # search-by-meaning (all-MiniLM-L6-v2). Empty = keyword fallbacks, everything still works.
    hf_token: str = ""
    hf_base_url: str = "https://router.huggingface.co/hf-inference/models"
    hf_sentiment_model: str = "ProsusAI/finbert"
    hf_embedding_model: str = "sentence-transformers/all-MiniLM-L6-v2"
    hf_multilingual_model: str = "intfloat/multilingual-e5-small"      # Sinhala + 100 languages, for Sinhala searches
    hf_zero_shot_model: str = "MoritzLaurer/deberta-v3-large-zeroshot-v2.0"   # falls back to facebook/bart-large-mnli
    hf_tts_si_model: str = "facebook/mms-tts-sin"                   # Sinhala voice for the wake-up message (best effort)
    hf_translate_model: str = "facebook/nllb-200-distilled-600M"     # Sinhala <-> English when no AI key is set
    ai_transcription: bool = True
    openai_model_small: str = "gpt-4o-mini"
    openai_model_balanced: str = "gpt-4o-mini"
    openai_model_reasoning: str = "gpt-4o"
    openai_embedding_model: str = "text-embedding-3-small"
    openai_embedding_dimensions: int = 1536
    openai_transcription_model: str = "whisper-1"
    openai_input_price_per_million: Decimal = Decimal("0")
    openai_output_price_per_million: Decimal = Decimal("0")
    cors_origins: str = "http://localhost:3000,http://localhost:8081"
    service_token: str = "dev-service-token"
    # Turn off on any internet-facing server once your own account exists, so strangers who find
    # the URL cannot sign up. Existing users can still sign in.
    registration_open: bool = True
    # Attempt limit (services/login_guard.py): wrong passwords per email in the window, per client IP, and sign-ups per IP
    # per hour. 0 turns that check off.
    login_max_failures: int = 5
    login_window_minutes: int = 15
    login_ip_max_failures: int = 30
    register_max_per_hour: int = 10
    # Second brain: an interest/intention is only resurfaced after it is this many days old.
    resurface_min_age_days: int = 7
    # Phase 5 (Fiverr F1): Gmail read-only connection. All empty = the feature shows "not configured".
    # TOKEN_ENCRYPTION_KEY is a Fernet key (encrypts OAuth tokens before they reach the database). Generate with:
    #   python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
    token_encryption_key: str = ""
    google_client_id: str = ""
    google_client_secret: str = ""
    # Must exactly match an "Authorized redirect URI" on the Google OAuth client.
    google_redirect_uri: str = ""
    # Where the browser goes after Google sends it back (the web app). Relative works behind the Vercel proxy.
    web_app_url: str = "/"


@lru_cache
def get_settings() -> Settings:
    settings = Settings()
    if settings.environment == "production":
        if settings.jwt_secret in WEAK_SECRETS or len(settings.jwt_secret) < 32:
            raise RuntimeError("Set a strong JWT_SECRET before running in production")
        if settings.database_url.startswith("sqlite"):
            raise RuntimeError("Production requires PostgreSQL")
        if settings.service_token in WEAK_SECRETS:
            raise RuntimeError("Set SERVICE_TOKEN before running in production")
    return settings


settings = get_settings()
