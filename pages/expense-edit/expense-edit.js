import mock from "./mock.js"
const api = require("../../utils/api.js")

Page({
  data:{
    catList:mock.catList,
    payerList:mock.payerList,
    participants:mock.participants,
    catIndex:0,
    payerIndex:0,
    form:{
      money:"",
      name:"",
      date:"2026-11-20",
      remark:""
    }
  },
  onMoneyInput(e){
    this.setData({"form.money":e.detail.value})
  },
  onNameInput(e){
    this.setData({"form.name":e.detail.value})
  },
  onRemarkInput(e){
    this.setData({"form.remark":e.detail.value})
  },
  onCatChange(e){
    this.setData({catIndex:Number(e.detail.value)})
  },
  onPayerChange(e){
    this.setData({payerIndex:Number(e.detail.value)})
  },
  onDateChange(e){
    this.setData({"form.date":e.detail.value})
  },
  toggleSelect(e){
    const id=Number(e.currentTarget.dataset.id)
    const arr=this.data.participants.map(item=>{
      if(item.id===id){
        return {...item,selected:!item.selected}
      }
      return item
    })
    this.setData({participants:arr})
  },
  saveBill(){
    //mock模拟保存，后续替换为 api.post("/expense/add",data)
    wx.navigateBack({
      delta:1
    })
  }
})
