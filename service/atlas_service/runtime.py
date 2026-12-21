"""部署入口的日志设置。"""
import logging


def configure_logging() -> None:
    """关闭 uvicorn 的原始访问日志，改由应用输出脱敏后的访问记录。

    uvicorn 的访问日志会记录完整地址，包括邀请令牌与会话编号。
    """
    logging.getLogger("uvicorn.access").disabled = True
    service = logging.getLogger("atlas.service")
    if not service.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(logging.Formatter("%(levelname)s %(name)s %(message)s"))
        service.addHandler(handler)
    service.setLevel(logging.INFO)
